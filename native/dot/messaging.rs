use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
const MAX: usize = 10 * 1024 * 1024;
async fn request(req: RequestBuilder, headers: &http::HeaderMap) -> Result<Value> {
    serde_json::from_slice(&bytes(req, headers).await?).map_err(|_| 14)
}

use chrono::{DateTime, Local};
use codex_http_client::RequestBuilder;
use uuid::Uuid;

async fn bytes(req: RequestBuilder, headers: &http::HeaderMap) -> Result<Vec<u8>> {
    let mut res = req
        .headers(headers.clone())
        .header(
            "User-Agent",
            codex_login::default_client::get_codex_user_agent(),
        )
        .timeout(Duration::from_secs(40))
        .send()
        .await
        .map_err(|_| 13)?;
    match res.status().as_u16() {
        200..=299 => {}
        401 => return Err(16),
        403 => return Err(17),
        429 => return Err(15),
        _ => return Err(13),
    }
    let mut body = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| 13)? {
        if body.len() + chunk.len() > MAX {
            return Err(14);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

fn reply_payload(topic: &str, text: &str, token: &str) -> Value {
    json!({"content":{"text":text,"attachments":[]},"used_dictation":false,
 "request_id":token,"idempotency_token":token,"activity_topic_id":topic,
 "timezone_offset_min":-Local::now().offset().local_minus_utc()/60})
}

pub(super) async fn run(
    input: &Value,
    entry: &Value,
    client: &RouteAwareClientPool,
    headers: http::HeaderMap,
) -> Result<Value> {
    let name = field(input, "name");
    let dot = field(entry, "id");
    let room = field(entry, "messaging_room_id");
    Uuid::parse_str(room).map_err(|_| 12)?;
    let base = format!("{BASE}/messaging/rooms/{room}");
    let info = request(client.get(&base), &headers).await?;
    if field(&info, "id") != room
        || field(&info, "aeon_id") != dot
        || field(&info, "membership_status") != "active"
    {
        return Err(12);
    }
    let members = info["members"].as_array().ok_or(12)?;
    let member = |is_dot: bool| -> Result<&str> {
        let mut ids = members.iter().filter(|m| {
            if is_dot {
                field(m, "aeon_id") == dot
            } else {
                m["aeon_id"].is_null()
            }
        });
        let id = field(ids.next().ok_or(12)?, "account_user_id");
        if id.is_empty() || ids.next().is_some() {
            return Err(12);
        }
        Ok(id)
    };
    let viewer = member(false)?;
    let agent = member(true)?;
    let messages = format!("{base}/messages");
    match field(input, "op") {
        "reply" => {
            let id = field(input, "id");
            let text = field(input, "text");
            if matches!(id, "" | "." | "..") || text.is_empty() || text.len() > 8000 {
                return Err(14);
            }
            let mut url = endpoint(Some(dot), false)?;
            url.path_segments_mut()
                .map_err(|_| 14)?
                .extend(["activity", "topics", id]);
            url.set_query(Some("include_attachments=true"));
            let topic = request(client.get(url), &headers).await?;
            if field(&topic, "id") != id {
                return Err(12);
            }
            let token = Uuid::new_v4().to_string();
            let sent = request(
                client.post(messages).json(&reply_payload(id, text, &token)),
                &headers,
            )
            .await?;
            if field(&sent, "request_id") != token
                || field(&sent, "activity_topic_id") != id
                || field(&sent, "account_user_id") != viewer
            {
                return Err(14);
            }
            Ok(json!({"name":name,"id":id,"sent":true}))
        }
        "sendFiles" => {
            let files = input["files"].as_array().ok_or(14)?;
            let text = field(input, "text");
            if !(1..=4).contains(&files.len()) || text.len() > 8000 {
                return Err(14);
            }
            let mut remaining = MAX;
            let mut parts = Vec::new();
            for f in files {
                let filename = field(f, "name");
                let mime = field(f, "mime");
                if filename.is_empty()
                    || filename.len() > 512
                    || filename
                        .chars()
                        .any(|c| c.is_control() || "/\\\"".contains(c))
                    || mime.is_empty()
                    || !mime.contains('/')
                    || !mime
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"/.+_-".contains(&c))
                {
                    return Err(14);
                }
                let data = STANDARD.decode(field(f, "data")).map_err(|_| 14)?;
                if data.is_empty() {
                    return Err(14);
                }
                remaining = remaining.checked_sub(data.len()).ok_or(14)?;
                let boundary = Uuid::new_v4().to_string();
                let mut body=format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\nContent-Type: {mime}\r\n\r\n").into_bytes();
                body.extend_from_slice(&data);
                body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
                parts.push((boundary, body));
            }
            let mut attachments = Vec::new();
            for (boundary, body) in parts {
                let f = request(
                    client
                        .post(format!("{base}/files"))
                        .header(
                            "Content-Type",
                            format!("multipart/form-data; boundary={boundary}"),
                        )
                        .body(body),
                    &headers,
                )
                .await?;
                let id = field(&f, "id");
                if !valid_id(id) {
                    return Err(14);
                }
                attachments.push(json!({"type":"file","file_id":id}));
            }
            let token = Uuid::new_v4().to_string();
            let body = json!({"content":{"text":text,"attachments":attachments},"request_id":token,"idempotency_token":token});
            let sent = request(client.post(messages).json(&body), &headers).await?;
            if field(&sent, "request_id") != token || field(&sent, "account_user_id") != viewer {
                return Err(14);
            }
            Ok(json!({"name":name,"sent":true}))
        }
        "references" | "download" => {
            let download = field(input, "op") == "download";
            let mut refs = Vec::new();
            let mut before = String::new();
            let mut seen = HashSet::new();
            let pages = if download || input["history"] == true {
                5
            } else {
                1
            };
            for _ in 0..pages {
                let mut req = client.get(&messages).query(&[("limit", "25")]);
                if !before.is_empty() {
                    req = req.query(&[("before", &before)]);
                }
                let page = request(req, &headers).await?;
                let items = page["items"].as_array().ok_or(14)?;
                for m in items {
                    if !seen.insert(field(m, "id").to_owned()) {
                        continue;
                    }
                    let id = field(m, "activity_topic_id");
                    if !m["deleted_at"].is_null() {
                        continue;
                    }
                    let sender = field(m, "account_user_id");
                    let role = if sender == viewer {
                        "you"
                    } else if sender == agent {
                        "dot"
                    } else {
                        continue;
                    };
                    let Ok(at) = DateTime::parse_from_rfc3339(field(m, "created_at")) else {
                        continue;
                    };
                    let text = field(&m["content"], "text");
                    let mut files = Vec::new();
                    for a in m["content"]["attachments"].as_array().into_iter().flatten() {
                        let key = field(a, "file_id");
                        if field(a, "type") != "file" || !valid_id(key) {
                            continue;
                        }
                        if download && key == field(input, "id") {
                            let meta = request(client.get(format!("{base}/files/{key}")), &headers)
                                .await?;
                            if field(&meta, "id") != key {
                                return Err(12);
                            }
                            let (url, auth) = location(field(&meta, "download_url"))?;
                            let data = if auth {
                                bytes(client.get(url), &headers).await?
                            } else {
                                let pool =
                                    RouteAwareClientPool::new_without_redirects_or_request_logging(
                                        HttpClientFactory::new(OutboundProxyPolicy::ReqwestDefault)
                                            .with_system_proxy_fallback(),
                                        ClientRouteClass::Other,
                                    );
                                bytes(pool.get(url), &http::HeaderMap::new()).await?
                            };
                            return Ok(
                                json!({"name":name,"mime":field(&meta,"mime_type"),"data":STANDARD.encode(data)}),
                            );
                        }
                        files.push(json!({"id":key,"name":field(&a["file"],"name"),"mime":field(&a["file"],"mime_type")}));
                    }
                    if files.is_empty() && (id.is_empty() || text.is_empty()) {
                        continue;
                    }
                    refs.push(json!({"messageId":field(m,"id"),"files":files,"id":id,"title":field(m,"activity_topic_title"),"text":text,"role":role,"time":at.with_timezone(&Local).format("%H:%M").to_string()}));
                }
                let cursor = field(&page, "prev_cursor");
                let next = if !cursor.is_empty() {
                    cursor
                } else if items.len() == 25 {
                    field(&items[0], "id")
                } else {
                    break;
                };
                if next.is_empty() || next == before {
                    break;
                }
                before = next.to_owned();
            }
            if download {
                return Err(12);
            }
            Ok(json!({"name":name,"references":refs}))
        }
        _ => Err(14),
    }
}
#[test]
fn sends_topic_without_changing_text() {
    let body = reply_payload("topic", "已经做完了吗？", "key");
    assert_eq!(body["activity_topic_id"], "topic");
    assert_eq!(body["content"]["text"], "已经做完了吗？");
    assert_eq!(body["request_id"], body["idempotency_token"]);
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
}
fn location(link: &str) -> Result<(url::Url, bool)> {
    if link.starts_with("//") || link.contains('\\') {
        return Err(14);
    }
    let base = url::Url::parse(&format!("{BASE}/")).map_err(|_| 14)?;
    let mut url = base.join(link).map_err(|_| 14)?;
    if !url.username().is_empty()
        || url.password().is_some()
        || url.scheme() != "https"
        || url.port().is_some()
    {
        return Err(14);
    }
    if url.origin() == base.origin() {
        let path = url
            .path()
            .strip_prefix("/backend-api")
            .or_else(|| url.path().strip_prefix("/__codex-api"))
            .unwrap_or(url.path());
        if !matches!(
            path,
            "/estuary/content" | "/estuary/content/" | "/estuary/decryption_proxy"
        ) && !path
            .strip_prefix("/estuary/public_content/enc/")
            .is_some_and(valid_id)
        {
            return Err(14);
        }
        url.set_path(&format!("/backend-api{path}"));
        return Ok((url, true));
    }
    if url.host_str().is_some_and(|h| {
        h.ends_with(".oaiusercontent.com") || h.ends_with(".blob.core.windows.net")
    }) {
        return Ok((url, false));
    }
    Err(14)
}
#[test]
fn storage_has_no_auth() {
    assert!(!location("https://a.oaiusercontent.com/file").unwrap().1);
    assert!(location("/backend-api/estuary/content?id=1").unwrap().1);
    assert!(location("https://chatgpt.com/other").is_err());
    assert!(location("http://a.oaiusercontent.com/file").is_err());
    assert!(location("https://a.oaiusercontent.com.invalid/").is_err());
}

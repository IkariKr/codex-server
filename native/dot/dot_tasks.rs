#![cfg_attr(all(windows, not(test)), windows_subsystem = "windows")]
// Built against OpenAI's codex-model-provider (see build.ps1).
// Keep credentials inside codex-login and its HTTP provider.
use codex_http_client::{
    ClientRouteClass, HttpClientFactory, OutboundProxyPolicy, RouteAwareClientPool,
};
use codex_login::{AuthCredentialsStoreMode, AuthKeyringBackendKind, AuthRouteConfig, CodexAuth};
use serde_json::{Value, json};
use std::{collections::HashSet, env, path::PathBuf, time::Duration};

mod detail;
mod messaging;
const BASE: &str = "https://chatgpt.com/backend-api";
type Result<T> = std::result::Result<T, i32>;

fn field<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or("").trim()
}

// Dot identifiers are opaque. Encode them as a single segment like the TUI.
fn endpoint(id: Option<&str>, automations: bool) -> Result<url::Url> {
    let mut url = url::Url::parse(BASE).map_err(|_| 14)?;
    let mut path = url.path_segments_mut().map_err(|_| 14)?;
    path.push("tbo");
    if let Some(id) = id {
        if matches!(id, "" | "." | ".." | "primary") || id.chars().any(char::is_control) {
            return Err(11);
        }
        path.push(id);
        if automations {
            path.push("automations");
        }
    } else {
        path.push("primary");
    }
    drop(path);
    Ok(url)
}

async fn load(activity: bool, input: Option<Value>) -> Result<Value> {
    let home = env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| env::var_os("USERPROFILE").map(|p| PathBuf::from(p).join(".codex")))
        .ok_or(10)?;
    let factory =
        HttpClientFactory::new(OutboundProxyPolicy::ReqwestDefault).with_system_proxy_fallback();
    let config = AuthRouteConfig::from_http_client_factory(factory.clone());
    let auth = CodexAuth::from_auth_storage(
        &home,
        AuthCredentialsStoreMode::default(),
        Some(BASE),
        AuthKeyringBackendKind::default(),
        &config,
    )
    .await
    .map_err(|_| 10)?
    .ok_or(10)?;
    if !matches!(auth, CodexAuth::Chatgpt(_)) || auth.is_fedramp_account() {
        return Err(10);
    }
    let provider = codex_model_provider::auth_provider_from_auth(&auth);
    let client =
        RouteAwareClientPool::with_chatgpt_cloudflare_cookies_without_redirects_or_request_logging(
            factory,
            ClientRouteClass::Api,
        );
    let get = |path: url::Url, cursor: Option<String>| {
        let mut req = client.get(path.clone());
        if path.path().ends_with("/activity/topics") {
            req = req.query(&[
                ("limit", "25"),
                ("include_computer_use", "true"),
                ("include_attachments", "true"),
            ]);
            if let Some(c) = cursor {
                req = req.query(&[("cursor", c)])
            }
        } else if path.path().ends_with("/automations") {
            req = req.query(&[("limit", "100")]);
            if let Some(c) = cursor {
                req = req.query(&[("cursor", c)])
            }
        }
        let headers = provider.to_auth_headers();
        async move {
            let mut res = req
                .headers(headers.map_err(|_| 10)?)
                .header(
                    "User-Agent",
                    codex_login::default_client::get_codex_user_agent(),
                )
                .timeout(Duration::from_secs(12))
                .send()
                .await
                .map_err(|_| 13)?;
            match res.status().as_u16() {
                200 => {}
                401 => return Err(16),
                403 => return Err(17),
                429 => return Err(15),
                _ => return Err(13),
            }
            let mut body = Vec::new();
            while let Some(chunk) = res.chunk().await.map_err(|_| 13)? {
                if body.len() + chunk.len() > 4 * 1024 * 1024 {
                    return Err(14);
                }
                body.extend_from_slice(&chunk);
            }
            serde_json::from_slice::<Value>(&body).map_err(|_| 14)
        }
    };
    let primary = get(endpoint(None, false)?, None).await?;
    let p = &primary["profile"];
    let id = field(p, "id");
    if field(p, "display_name").is_empty() || field(p, "messaging_room_id").is_empty() {
        return Err(11);
    }
    // Recheck the current room and grant as in the TUI automation reader.
    let entry = get(endpoint(Some(id), false)?, None).await?;
    if field(&entry, "id") != id
        || field(&entry, "messaging_room_id") != field(p, "messaging_room_id")
        || !matches!(field(&entry, "scope"), "" | "personal")
        || entry["created_by_me"] == false
        || !entry["service_account_account_user_id"].is_null()
        || field(&entry, "active_root_thread_id").is_empty()
    {
        return Err(12);
    }
    if let Some(input) = input {
        if field(&input, "name") != field(p, "display_name") {
            return Err(12);
        }
        if field(&input, "op") == "browser" {
            let offer = input["sdp"].as_str().ok_or(14)?;
            if !offer.starts_with("v=0\r\n")
                || offer.len() > 65536
                || !offer.contains("\r\nm=video ")
            {
                return Err(14);
            }
            let mut thread = field(&entry, "active_root_thread_id").to_string();
            let mut woke = false;
            let start = std::time::Instant::now();
            loop {
                let mut status_url = endpoint(Some(id), false)?;
                status_url
                    .path_segments_mut()
                    .map_err(|_| 14)?
                    .extend(["environment", "status"]);
                status_url
                    .query_pairs_mut()
                    .append_pair("thread_id", &thread);
                let state = get(status_url, None).await?;
                let desktop = state["capabilities"]
                    .as_array()
                    .and_then(|items| items.iter().find(|x| field(x, "type") == "remote_desktop"));
                let phase = desktop.map(|x| field(x, "status")).unwrap_or("");
                if phase == "ready" {
                    break;
                }
                if phase != "starting" && field(&state, "status") != "offline" && !woke {
                    return Err(22);
                }
                if input["wake"] != true {
                    return Err(if phase == "starting" { 21 } else { 20 });
                }
                if start.elapsed() > Duration::from_secs(35) {
                    return Err(21);
                }
                if field(&state, "status") == "offline" && phase != "starting" && !woke {
                    let mut wake = endpoint(Some(id), false)?;
                    wake.path_segments_mut()
                        .map_err(|_| 14)?
                        .extend(["environment", "wake"]);
                    let response = client
                        .post(wake)
                        .headers(provider.to_auth_headers().map_err(|_| 10)?)
                        .timeout(Duration::from_secs(12))
                        .send()
                        .await
                        .map_err(|_| 13)?;
                    match response.status().as_u16() {
                        401 => return Err(16),
                        403 => return Err(17),
                        429 => return Err(15),
                        200..=299 => (),
                        _ => return Err(23),
                    }
                    let result: Value = response.json().await.map_err(|_| 14)?;
                    let root = field(&result, "root_thread_id");
                    if root.is_empty() {
                        return Err(23);
                    }
                    thread = root.to_owned();
                    woke = true;
                }
                tokio::time::sleep(Duration::from_millis(1200)).await;
            }
            let mut res = client
                .post(url::Url::parse("https://realtime.chatgpt.com/v1/cua").map_err(|_| 14)?)
                .query(&[
                    ("source", "aeon"),
                    ("thread_id", thread.as_str()),
                    ("aeon_id", id),
                ])
                .headers(provider.to_auth_headers().map_err(|_| 10)?)
                .header("Content-Type", "application/sdp")
                .body(offer.to_owned())
                .timeout(Duration::from_secs(30))
                .send()
                .await
                .map_err(|_| 13)?;
            match res.status().as_u16() {
                200..=299 => (),
                401 => return Err(16),
                403 => return Err(17),
                429 => return Err(15),
                _ => return Err(24),
            }
            let mut answer = Vec::new();
            while let Some(part) = res.chunk().await.map_err(|_| 13)? {
                if answer.len() + part.len() > 65536 {
                    return Err(14);
                }
                answer.extend_from_slice(&part);
            }
            if !answer.starts_with(b"v=0") {
                return Err(14);
            }
            return Ok(
                json!({"name":field(p,"display_name"),"sdp":String::from_utf8(answer).map_err(|_|14)?}),
            );
        }
        if field(&input, "op") == "detail" {
            return detail::run(&input, id, get).await;
        }
        return messaging::run(
            &input,
            &entry,
            &client,
            provider.to_auth_headers().map_err(|_| 10)?,
        )
        .await;
    }
    let mut items = Vec::new();
    let mut seen = HashSet::new();
    let mut ids = HashSet::new();
    let mut cursor = None;
    let mut url = endpoint(Some(id), !activity)?;
    if activity {
        url.path_segments_mut()
            .map_err(|_| 14)?
            .extend(["activity", "topics"]);
    }
    for _ in 0..25 {
        let page = get(url.clone(), cursor.take()).await?;
        for task in page[if activity { "data" } else { "items" }]
            .as_array()
            .ok_or(14)?
        {
            let key = field(task, "id");
            if key.is_empty() || !ids.insert(key.to_owned()) {
                continue;
            }
            if activity {
                items.push(topic(task, key))
            } else if let Some(item) = label(task, key)? {
                items.push(item)
            }
        }
        let next = field(&page, if activity { "next_cursor" } else { "cursor" });
        if next.is_empty() {
            return Ok(json!({"name":field(p,"display_name"),"items":items}));
        }
        if !seen.insert(next.to_owned()) {
            return Err(14);
        }
        cursor = Some(next.to_owned());
    }
    Err(14)
}
fn label(task: &Value, key: &str) -> Result<Option<Value>> {
    let watch = field(task, "timing_mode") == "condition_watch";
    if !watch
        && field(task, "executor") != "local"
        && task["next_run_times"].as_array().ok_or(14)?.is_empty()
    {
        return Ok(None);
    }
    let Some(title) = [field(task, "display_title"), field(task, "title")]
        .into_iter()
        .find(|x| !x.is_empty())
    else {
        return Ok(None);
    };
    let enabled = task["is_enabled"].as_bool().ok_or(14)?;
    let status = if !enabled {
        "Paused"
    } else if watch {
        "Monitoring"
    } else {
        "Scheduled"
    };
    Ok(Some(
        json!({"title":title,"status":status,"enabled":enabled,"id":key,"schedule":field(task,"display_schedule")}),
    ))
}
#[tokio::main(flavor = "current_thread")]
async fn main() {
    let mode = env::args().nth(1);
    let input = if mode.as_deref() == Some("native") {
        use std::io::Read;
        Some(
            serde_json::from_reader(std::io::stdin().lock().take(16 * 1024 * 1024))
                .unwrap_or_else(|_| std::process::exit(14)),
        )
    } else {
        None
    };
    match load(mode.as_deref() == Some("activity"), input).await {
        Ok(data) => println!("{data}"),
        Err(code) => std::process::exit(code),
    }
}

#[test]
fn automation_labels() {
    let mut task = json!({"title":"test","is_enabled":true,"next_run_times":[],"prompt":"hidden"});
    assert_eq!(label(&task, "1").unwrap(), None);
    task["executor"] = json!("local");
    let data = label(&task, "1").unwrap().unwrap();
    assert_eq!(data["status"], "Scheduled");
    assert!(data.get("prompt").is_none());
    task["timing_mode"] = json!("condition_watch");
    assert_eq!(label(&task, "1").unwrap().unwrap()["status"], "Monitoring");
    task["is_enabled"] = json!(false);
    assert_eq!(label(&task, "1").unwrap().unwrap()["status"], "Paused");
}

#[test]
fn opaque_id_stays_in_one_segment() {
    let url = endpoint(Some("dot:abc/def?#%"), true).unwrap();
    assert_eq!(
        url.as_str(),
        "https://chatgpt.com/backend-api/tbo/dot:abc%2Fdef%3F%23%25/automations"
    );
    for bad in ["", ".", "..", "primary"] {
        assert!(endpoint(Some(bad), false).is_err());
    }
}

fn topic(row: &Value, id: &str) -> Value {
    let time = [
        "last_activity_at",
        "last_meaningful_update_time",
        "created_at",
    ]
    .into_iter()
    .find_map(|key| match &row[key] {
        Value::String(v) if !v.is_empty() => Some(v.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    })
    .unwrap_or_default();
    let files: Vec<_> = row["attachments"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|a| {
            ["filename", "file_name", "name"]
                .iter()
                .map(|k| field(a, k))
                .find(|v| !v.is_empty() && v.len() <= 512)
        })
        .collect();
    json!({"files":files,"id":id,"title":field(row,"title"),"status":field(row,"status"),
           "description":field(row,"description"),"emoji":field(row,"emoji"),"time":time})
}

#[test]
fn activity_projection() {
    let t = topic(
        &json!({"title":"test","description":"summary","status":"needs_attention","created_at":123,"attachments":["private"]}),
        "one",
    );
    assert_eq!(t["time"], "123");
    assert_eq!(t["status"], "needs_attention");
    assert!(t.get("attachments").is_none());
}

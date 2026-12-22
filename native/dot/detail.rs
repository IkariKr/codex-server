use super::*;
pub(super) async fn run<F, Fut>(input: &Value, id: &str, get: F) -> Result<Value>
where
    F: Fn(url::Url, Option<String>) -> Fut,
    Fut: Future<Output = Result<Value>>,
{
    let key = field(input, "id");
    if matches!(key, "" | "." | "..") || key.len() > 512 || key.chars().any(char::is_control) {
        return Err(14);
    }
    let mut url = endpoint(Some(id), false)?;
    url.path_segments_mut()
        .map_err(|_| 14)?
        .extend(["activity", "topics", key]);
    let mut summary = url.clone();
    summary.set_query(Some("include_attachments=true"));
    let row = get(summary, None).await?;
    if field(&row, "id") != key {
        return Err(12);
    }
    let mut result = Vec::new();
    let mut seen = HashSet::new();
    let mut ids = HashSet::new();
    url.path_segments_mut().map_err(|_| 14)?.push("items");
    url.set_query(Some("limit=25"));
    for _ in 0..25 {
        let page = get(url.clone(), None).await?;
        if field(&page["topic"], "id") != key {
            return Err(12);
        }
        let start = &page["start"];
        if !field(start, "label").is_empty() && ids.insert("start".to_string()) {
            result.push(json!({"id":"start","title":field(start,"label"),"description":"","status":"complete","time":field(start,"created_at"),"emoji":""}));
        }
        for item in page["data"].as_array().ok_or(14)? {
            let item_id = field(item, "id");
            if item_id.is_empty() || !ids.insert(item_id.to_owned()) {
                continue;
            }
            result.push(topic(item, item_id))
        }
        let next = field(&page, "next_cursor");
        if next.is_empty() {
            result.sort_by_cached_key(|item| field(item, "time").to_owned());
            return Ok(json!({"name":field(input,"name"),"topic":topic(&row,key),"items":result}));
        }
        if !seen.insert(next.to_owned()) {
            return Err(14);
        }
        url.set_query(Some("limit=25"));
        url.query_pairs_mut().append_pair("cursor", next);
    }
    Err(14)
}

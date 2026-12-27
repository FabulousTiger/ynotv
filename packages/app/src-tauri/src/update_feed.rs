//! Where the in-app updater looks. The addresses are fixed here; the UI only picks a channel.

const DOWNLOADS: &str = "https://github.com/FabulousTiger/ynotv/releases/download/";
pub const STABLE_FEED: &str =
    "https://github.com/FabulousTiger/ynotv/releases/latest/download/latest.json";
pub const RELEASES_API: &str =
    "https://api.github.com/repos/FabulousTiger/ynotv/releases?per_page=50";

/// latest.json of the highest version (by semver, not date) among published releases that have one.
pub fn newest_feed(releases: &serde_json::Value) -> Option<String> {
    releases
        .as_array()?
        .iter()
        .filter(|release| release["draft"].as_bool() != Some(true))
        .filter_map(|release| {
            let tag = release["tag_name"].as_str()?;
            let version = semver::Version::parse(tag.strip_prefix('v').unwrap_or(tag)).ok()?;
            let url = release["assets"]
                .as_array()?
                .iter()
                .find(|asset| asset["name"].as_str() == Some("latest.json"))?["browser_download_url"]
                .as_str()?;
            url.starts_with(DOWNLOADS)
                .then(|| (version, url.to_string()))
        })
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(_, url)| url)
}

/// The feed for a channel; `None` when there is nothing to offer (no release, rate limit, offline).
pub async fn feed_url(channel: &str) -> Option<String> {
    match channel {
        "stable" => Some(STABLE_FEED.to_string()),
        "preview" => {
            let client = reqwest::Client::builder()
                .user_agent("ynotv-updater")
                .timeout(std::time::Duration::from_secs(15))
                .build()
                .ok()?;
            let response = client
                .get(RELEASES_API)
                .header("Accept", "application/vnd.github+json")
                .send()
                .await
                .and_then(|r| r.error_for_status());
            match response {
                Ok(r) => newest_feed(&r.json::<serde_json::Value>().await.ok()?),
                Err(e) => {
                    log::warn!("[Updater] Release list unavailable: {e}");
                    None
                }
            }
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn release(tag: &str, draft: bool, asset: &str) -> serde_json::Value {
        json!({ "tag_name": tag, "draft": draft,
            "assets": [{ "name": asset, "browser_download_url": format!("{DOWNLOADS}{tag}/{asset}") }] })
    }

    #[test]
    fn preview_takes_the_highest_version_that_has_a_feed() {
        let list = json!([
            release("v2.6.1-beta.9", false, "latest.json"),
            release("v2.6.1-beta.10", false, "latest.json"),
            release("v2.6.1-beta.11", false, "setup.exe"),
            release("v2.7.0", true, "latest.json"),
            release("v2.6.0", false, "latest.json"),
        ]);
        assert_eq!(newest_feed(&list), Some(format!("{DOWNLOADS}v2.6.1-beta.10/latest.json")));
        let with_stable = json!([release("v2.6.1-beta.10", false, "latest.json"), release("v2.6.1", false, "latest.json")]);
        assert_eq!(newest_feed(&with_stable), Some(format!("{DOWNLOADS}v2.6.1/latest.json")));
    }

    #[test]
    fn nothing_usable_means_no_feed() {
        assert_eq!(newest_feed(&json!([])), None);
        assert_eq!(newest_feed(&json!({ "message": "API rate limit exceeded" })), None);
        let elsewhere = json!([{ "tag_name": "v9.0.0", "assets": [{ "name": "latest.json", "browser_download_url": "https://example.com/latest.json" }] }]);
        assert_eq!(newest_feed(&elsewhere), None);
    }
}

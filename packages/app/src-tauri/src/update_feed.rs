//! Where the in-app updater looks. The addresses are fixed here; the UI only picks a channel.

const DOWNLOADS: &str = "https://github.com/FabulousTiger/ynotv/releases/download/";
pub const STABLE_FEED: &str =
    "https://github.com/FabulousTiger/ynotv/releases/latest/download/latest.json";
pub const RELEASES_API: &str =
    "https://api.github.com/repos/FabulousTiger/ynotv/releases?per_page=50";
pub const LATEST_API: &str = "https://api.github.com/repos/FabulousTiger/ynotv/releases/latest";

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

/// The preview feed in a release list: `Ok(None)` when nothing is published, an error
/// when the reply is not a list or no published release carries a usable feed.
pub fn preview_feed(releases: &serde_json::Value) -> Result<Option<String>, String> {
    let list = releases.as_array().ok_or("unexpected reply to the release list")?;
    match newest_feed(releases) {
        Some(url) => Ok(Some(url)),
        None if list.iter().all(|r| r["draft"].as_bool() == Some(true)) => Ok(None),
        None => Err("no published release has an update feed".to_string()),
    }
}

async fn github_api(url: &str) -> Result<reqwest::Response, reqwest::Error> {
    reqwest::Client::builder()
        .user_agent("ynotv-updater")
        .timeout(std::time::Duration::from_secs(15))
        .build()?
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
}

/// Tells apart the two reasons the stable feed can be missing: no stable release at
/// all (GitHub answers 404 here) means no update, anything else is a failed check.
pub async fn has_no_stable_release() -> bool {
    github_api(LATEST_API).await.is_ok_and(|r| r.status().as_u16() == 404)
}

/// The feed for a channel. `Ok(None)` means there is no release to offer; an error
/// means it could not be found out.
pub async fn feed_url(channel: &str) -> Result<Option<String>, String> {
    match channel {
        "stable" => Ok(Some(STABLE_FEED.to_string())),
        "preview" => {
            let releases = github_api(RELEASES_API)
                .await
                .and_then(|r| r.error_for_status())
                .map_err(|e| format!("release list unavailable: {e}"))?
                .json::<serde_json::Value>()
                .await
                .map_err(|e| format!("release list unreadable: {e}"))?;
            preview_feed(&releases)
        }
        _ => Ok(None),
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
    fn a_failed_preview_check_is_not_the_same_as_no_release() {
        assert_eq!(preview_feed(&json!([])), Ok(None));
        assert_eq!(preview_feed(&json!([release("v2.7.0", true, "latest.json")])), Ok(None));
        assert!(preview_feed(&json!({ "message": "API rate limit exceeded" })).is_err());
        assert!(preview_feed(&json!([release("v2.6.0", false, "setup.exe")])).is_err());
        assert!(matches!(preview_feed(&json!([release("v2.6.0", false, "latest.json")])), Ok(Some(_))));
    }

    #[test]
    fn nothing_usable_means_no_feed() {
        assert_eq!(newest_feed(&json!([])), None);
        assert_eq!(newest_feed(&json!({ "message": "API rate limit exceeded" })), None);
        let elsewhere = json!([{ "tag_name": "v9.0.0", "assets": [{ "name": "latest.json", "browser_download_url": "https://example.com/latest.json" }] }]);
        assert_eq!(newest_feed(&elsewhere), None);
    }
}

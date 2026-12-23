//! Keeps provider credentials, which Xtream puts in stream URLs, out of logs,
//! the UI and stored history.

/// Mask Xtream credentials (`/series|movie|live/<user>/<pass>/...`) and query strings.
pub fn url(url: &str) -> String {
    let base = url.split('?').next().unwrap_or(url);
    let parts: Vec<&str> = base.split('/').collect();
    let mut out: Vec<String> = Vec::with_capacity(parts.len());
    let mut i = 0;
    while i < parts.len() {
        out.push(parts[i].to_string());
        if matches!(parts[i], "series" | "movie" | "live" | "timeshift") && i + 2 < parts.len() {
            out.push("<user>".to_string());
            out.push("<pass>".to_string());
            i += 3;
            continue;
        }
        i += 1;
    }
    out.join("/")
}

/// `url` applied to every URL inside free text: an error message or a tool's output line.
pub fn text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(mark) = rest.find("://") {
        let start = rest[..mark]
            .rfind(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-')))
            .map_or(0, |i| i + rest[i..].chars().next().map_or(1, char::len_utf8));
        let end = rest[mark..]
            .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>'))
            .map_or(rest.len(), |i| mark + i);
        let found = rest[start..end].trim_end_matches(|c| matches!(c, ':' | ',' | '.' | ';' | ')' | ']'));
        out.push_str(&rest[..start]);
        out.push_str(&url(found));
        out.push_str(&rest[start + found.len()..end]);
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}

/// A reqwest failure with its cause chain (DNS, connect, TLS) and without the request URL,
/// which reqwest's `Display` would otherwise append in full.
pub fn request_error(error: reqwest::Error) -> String {
    let error = error.without_url();
    let mut message = error.to_string();
    let mut source = std::error::Error::source(&error);
    while let Some(cause) = source {
        message.push_str(&format!(": {cause}"));
        source = cause.source();
    }
    text(&message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn request_error_does_not_carry_the_stream_url() {
        // Port 1 is closed, so the request fails the way a dead provider does.
        let error = reqwest::Client::new()
            .get("http://127.0.0.1:1/movie/alice/hunter2/7.mkv?token=abc")
            .send()
            .await
            .unwrap_err();
        let message = request_error(error);
        for secret in ["/movie/alice/hunter2/", "hunter2", "token=abc"] {
            assert!(!message.contains(secret), "{message}");
        }
        assert!(message.contains(": "), "the cause is kept: {message}");
    }

    #[test]
    fn text_masks_urls_and_keeps_the_words_around_them() {
        assert_eq!(
            text("[http @ 0x1] http://h:80/movie/u/p/1.mkv?x=y: Server returned 403"),
            "[http @ 0x1] http://h:80/movie/<user>/<pass>/1.mkv: Server returned 403"
        );
        assert_eq!(text("no url here"), "no url here");
    }
}

//! Keeps provider credentials, which Xtream puts in stream URLs, out of logs,
//! the UI and stored history.

/// Mask the credentials a stream URL can carry: query, `user:pass@` and Xtream path forms
/// (`/live|movie|series|timeshift/<user>/<pass>/...`, `/<user>/<pass>/<id>`, `/play/<token>`,
/// `/hls|hlsr/<tokens>/<file>`).
pub fn url(url: &str) -> String {
    let base = url.split(['?', '#']).next().unwrap_or(url);
    let mut parts: Vec<String> = base.split('/').map(str::to_string).collect();
    // `scheme://host/...` splits into ["scheme:", "", "host", ...].
    let host = if base.contains("://") && parts.len() > 2 { 2 } else { 0 };
    if let Some((_, name)) = parts[host].rsplit_once('@') {
        parts[host] = format!("<user>:<pass>@{name}");
    }
    let len = parts.len();
    let mut known_form = false;
    let mut i = host + 1;
    while i < len {
        let masked = match parts[i].as_str() {
            "live" | "movie" | "series" | "timeshift" if i + 2 < len => i + 1..i + 3,
            "play" if i + 1 < len => i + 1..i + 2,
            "hls" | "hlsr" if i + 2 < len => i + 1..len - 1,
            _ => {
                i += 1;
                continue;
            }
        };
        known_form = true;
        i = masked.end;
        mask(&mut parts[masked]);
    }
    // The short Xtream form has no keyword: two segments before a numeric stream id.
    if !known_form && len >= host + 4 {
        let id = parts[len - 1].split('.').next().unwrap_or("");
        if !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()) {
            mask(&mut parts[len - 3..len - 1]);
        }
    }
    parts.join("/")
}

/// Replace path segments by `<user>`, `<pass>`, then `<token>`.
fn mask(segments: &mut [String]) {
    let names: &[&str] = if segments.len() == 1 { &["<token>"] } else { &["<user>", "<pass>"] };
    for (i, segment) in segments.iter_mut().enumerate() {
        *segment = names.get(i).copied().unwrap_or("<token>").to_string();
    }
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

    #[test]
    fn every_stream_url_form_hides_the_credentials() {
        let paths = [
            "live/alice/hunter2/7.ts",
            "movie/alice/hunter2/7.mkv",
            "series/alice/hunter2/7",
            "timeshift/alice/hunter2/60/2026-01-01:10-00/7.ts",
            "alice/hunter2/7",
            "alice/hunter2/7.m3u8",
            "panel/alice/hunter2/7.ts",
            "play/hunter2",
            "live/play/hunter2/7",
            "hls/alice/hunter2/7_1.ts",
            "hlsr/hunter2/alice/hunter2/7/abc/1.ts",
        ];
        for host in ["http://h:8080", "https://alice:hunter2@h"] {
            for path in paths {
                for tail in ["", "?token=hunter2", "#hunter2"] {
                    let input = format!("{host}/{path}{tail}");
                    let line = format!("ERROR: unable to download '{input}': HTTP Error 403");
                    for out in [url(&input), text(&line)] {
                        assert!(!out.contains("hunter2"), "{input} -> {out}");
                        assert!(!out.contains("alice"), "{input} -> {out}");
                    }
                    assert_eq!(url(&url(&input)), url(&input), "not idempotent: {input}");
                }
            }
        }
    }

    #[test]
    fn urls_without_credentials_stay_readable() {
        for plain in ["http://h/video/stream.m3u8", "http://h/xmltv.php", "http://h/a/7.ts", "http://h"] {
            assert_eq!(url(plain), plain);
        }
    }
}

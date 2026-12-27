//! Builds the proxy address from the settings. A proxy that is switched on but
//! cannot be used must block traffic, never let it go out directly.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

/// Refuses every connection. It is an `http://` address because mpv and ffmpeg
/// skip other kinds of proxy address and would then connect directly.
pub const BLOCKED: &str = "http://127.0.0.1:0";

/// The address for a proxy that is switched on. `server` is `host[:port]`,
/// optionally with a `socks5://` or `socks5h://` prefix.
pub fn proxy_url(server: &str, username: &str, password: &str) -> String {
    build(server.trim(), username, password).unwrap_or_else(|| BLOCKED.to_string())
}

/// The proxy address the settings ask for; `None` only when the proxy is off.
pub fn configured(settings: &serde_json::Map<String, serde_json::Value>) -> Option<String> {
    let text = |key: &str| settings.get(key).and_then(|v| v.as_str()).unwrap_or("");
    if !settings.get("socks5ProxyEnabled").and_then(|v| v.as_bool()).unwrap_or(false) {
        return None;
    }
    let server = text("socks5ProxyServer").trim();
    // A blank address gives `BLOCKED`
    Some(proxy_url(server, text("socks5ProxyUsername"), text("socks5ProxyPassword")))
}

static GENERATION: AtomicU64 = AtomicU64::new(0);

/// Call after the proxy settings changed, so cached HTTP clients are rebuilt.
pub fn settings_changed() {
    GENERATION.fetch_add(1, Ordering::SeqCst);
}

/// A value that holds on to the proxy settings it was built with, such as an HTTP client.
pub struct Cached<T>(Mutex<Option<(u64, T)>>);

impl<T: Clone> Cached<T> {
    pub const fn new() -> Self {
        Self(Mutex::new(None))
    }

    pub fn get(&self, build: impl FnOnce() -> T) -> T {
        let mut cached = self.0.lock().unwrap();
        let current = GENERATION.load(Ordering::SeqCst);
        match &*cached {
            Some((generation, value)) if *generation == current => value.clone(),
            _ => cached.insert((current, build())).1.clone(),
        }
    }
}

fn build(server: &str, username: &str, password: &str) -> Option<String> {
    let (scheme, rest) = server.split_once("://").unwrap_or(("socks5h", server));
    if scheme != "socks5" && scheme != "socks5h" {
        return None;
    }
    let rest = rest.strip_suffix('/').unwrap_or(rest);
    // A login typed into the server field is only used when the login fields are empty
    let (typed_login, host) = match rest.rsplit_once('@') {
        Some((login, host)) => (Some(login), host),
        None => (None, rest),
    };
    let unsafe_char = |c: char| !c.is_ascii_graphic() || "/?#@\\".contains(c);
    if host.is_empty() || host.ends_with(':') || host.contains('%') || host.chars().any(unsafe_char) {
        return None;
    }
    url::Url::parse(&format!("http://{host}")).ok()?;

    let login = match typed_login {
        _ if !username.is_empty() => {
            if typed_login.is_some() {
                return None;
            }
            format!("{}:{}@", encode(username), encode(password))
        }
        Some(login) if login.chars().any(unsafe_char) => return None,
        Some(login) => format!("{login}@"),
        None => String::new(),
    };
    Some(format!("{scheme}://{login}{host}"))
}

/// Percent-encodes everything but unreserved characters; the HTTP client decodes it again.
fn encode(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn special_characters_in_the_login_are_encoded() {
        assert_eq!(
            proxy_url("10.0.0.5:1080", "me@x", "p@s#/w?%41 ø"),
            "socks5h://me%40x:p%40s%23%2Fw%3F%2541%20%C3%B8@10.0.0.5:1080"
        );
        assert_eq!(proxy_url(" socks5://proxy.example:1080/ ", "u", "p"), "socks5://u:p@proxy.example:1080");
        assert_eq!(proxy_url("[::1]:1080", "", ""), "socks5h://[::1]:1080");
        assert_eq!(proxy_url("u:p@host:1080", "", ""), "socks5h://u:p@host:1080");
    }

    #[test]
    fn a_proxy_switched_on_without_an_address_blocks() {
        let settings = |v: serde_json::Value| configured(v.as_object().unwrap());
        for server in [serde_json::json!(""), serde_json::json!("  "), serde_json::Value::Null] {
            assert_eq!(settings(serde_json::json!({"socks5ProxyEnabled": true, "socks5ProxyServer": server})).as_deref(), Some(BLOCKED));
        }
        assert_eq!(settings(serde_json::json!({"socks5ProxyEnabled": true})).as_deref(), Some(BLOCKED));
        assert_eq!(settings(serde_json::json!({"socks5ProxyEnabled": false, "socks5ProxyServer": "h:1"})), None);
    }

    #[test]
    fn a_cached_client_is_rebuilt_after_a_settings_change() {
        let cache = Cached::new();
        assert_eq!((cache.get(|| 1), cache.get(|| 2)), (1, 1));
        settings_changed();
        assert_eq!((cache.get(|| 3), cache.get(|| 4)), (3, 3));
    }

    #[test]
    fn an_unusable_proxy_blocks() {
        for server in ["bad host:1080", "host:port", "host:99999", "host:", "http://host:8080", "host/path:1080", "pr\u{f8}xy:1080", "a:b#c@host", ":1080", "socks5://"] {
            assert_eq!(proxy_url(server, "", ""), BLOCKED, "{server}");
        }
        assert_eq!(proxy_url("u:p@host:1080", "other", "x"), BLOCKED);
    }

    /// The client must accept what is built: an address it rejects is ignored, which means a direct connection.
    #[test]
    fn the_http_client_uses_the_built_address() {
        use std::io::Read;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap().to_string();
        let login = std::thread::spawn(move || {
            use std::io::Write;
            let (mut conn, _) = listener.accept().unwrap();
            let mut buf = [0u8; 2];
            conn.read_exact(&mut buf).unwrap();
            conn.read_exact(&mut vec![0; buf[1] as usize]).unwrap();
            conn.write_all(&[5, 2]).unwrap();
            conn.read_exact(&mut buf).unwrap();
            let mut user = vec![0; buf[1] as usize];
            conn.read_exact(&mut user).unwrap();
            conn.read_exact(&mut buf[..1]).unwrap();
            let mut pass = vec![0; buf[0] as usize];
            conn.read_exact(&mut pass).unwrap();
            (String::from_utf8(user).unwrap(), String::from_utf8(pass).unwrap())
        });
        for (url, expect_login) in [(proxy_url(&address, "me@x", "p@s#/w%41"), true), (BLOCKED.to_string(), false)] {
            let proxy = reqwest::Proxy::all(&url).unwrap();
            let client = reqwest::Client::builder().proxy(proxy).timeout(std::time::Duration::from_secs(5)).build().unwrap();
            let result = tokio::runtime::Runtime::new().unwrap().block_on(async { client.get("http://example.invalid/").send().await });
            assert!(result.is_err(), "{expect_login}");
        }
        assert_eq!(login.join().unwrap(), ("me@x".to_string(), "p@s#/w%41".to_string()));
    }
}

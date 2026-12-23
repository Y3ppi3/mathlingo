//! Which URLs the main webview may load itself (no dependencies, so the rule is
//! unit-tested on any host: `rustc --edition 2021 --test src/navigation.rs`).

/// Host the bundled frontend is served from on Android
/// (`androidTauriProtocolHostname` in tauri.conf.json).
pub const APP_HOST: &str = "app.mathlingo.space";

/// May the main webview navigate to a URL with this scheme and host?
///
/// Only the app's own pages and Tauri's internal `*.localhost` protocols load
/// inside the app. `allow_http` (debug builds) also allows plain http: that is
/// how `tauri android dev` serves the Vite dev server from the computer.
pub fn stays_in_app(scheme: &str, host: Option<&str>, allow_http: bool) -> bool {
    match scheme {
        "https" => matches!(host, Some(h) if h == APP_HOST || h.ends_with(".localhost")),
        "http" => allow_http || matches!(host, Some(h) if h.ends_with(".localhost")),
        "about" | "data" | "blob" => true,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_pages_and_internal_protocols_stay_in_app() {
        assert!(stays_in_app("https", Some("app.mathlingo.space"), false));
        assert!(stays_in_app("https", Some("ipc.localhost"), false));
        assert!(stays_in_app("about", None, false));
    }

    #[test]
    fn foreign_pages_leave_the_app() {
        assert!(!stays_in_app("https", Some("mathlingo.space"), false));
        assert!(!stays_in_app("https", Some("example.com"), false));
        assert!(!stays_in_app(
            "https",
            Some("app.mathlingo.space.evil.example"),
            false
        ));
        assert!(!stays_in_app(
            "https",
            Some("evilapp.mathlingo.space"),
            false
        ));
        assert!(!stays_in_app("intent", Some("scan"), false));
        assert!(!stays_in_app("file", None, false));
        assert!(!stays_in_app("javascript", None, false));
    }

    #[test]
    fn plain_http_only_for_the_dev_server() {
        assert!(!stays_in_app("http", Some("192.168.1.20"), false));
        assert!(stays_in_app("http", Some("192.168.1.20"), true));
    }
}

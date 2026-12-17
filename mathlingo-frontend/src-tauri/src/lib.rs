//! MathLingo Android client: a thin Tauri shell.
//!
//! All UI, routing, API calls and the session flow live in the shared React
//! frontend (`../src`), bundled into the APK and served locally from
//! `https://app.mathlingo.space` (`androidTauriProtocolHostname` in
//! tauri.conf.json, see docs/ANDROID_CLIENT.md). The Rust side exposes no
//! custom commands: the only native capabilities are the ones listed in
//! `capabilities/default.json`, and they apply to the app's own origin only.

mod navigation;

use tauri::WebviewWindowBuilder;
use tauri_plugin_opener::OpenerExt;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // The main window is declared in tauri.conf.json with
            // `create: false` and built here, to attach the navigation guard.
            let config = app
                .config()
                .app
                .windows
                .first()
                .cloned()
                .ok_or("tauri.conf.json declares no window")?;
            let handle = app.handle().clone();
            WebviewWindowBuilder::from_config(app.handle(), &config)?
                .on_navigation(move |url| {
                    let allow_http = cfg!(debug_assertions);
                    if navigation::stays_in_app(url.scheme(), url.host_str(), allow_http) {
                        return true;
                    }
                    // Other https pages open in the system browser, never in
                    // the app's webview; other schemes are dropped.
                    if url.scheme() == "https" {
                        let _ = handle.opener().open_url(url.as_str(), None::<&str>);
                    }
                    false
                })
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running MathLingo");
}

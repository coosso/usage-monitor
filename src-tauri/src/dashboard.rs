//! The window with all the pages. It exists only while it is open.

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

pub const MAIN: &str = "main";

pub fn open(app: &AppHandle, page: Option<&str>) {
    in_dock(app, true);
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        if let Some(page) = page {
            let _ = window.emit("page", page);
        }
        return;
    }
    let url = format!("ui/index.html?page={}", page.unwrap_or("overview"));
    let builder = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App(url.into()))
        .title("Usage Monitor")
        .inner_size(1180.0, 820.0)
        .min_inner_size(760.0, 520.0);
    #[cfg(target_os = "macos")]
    let builder = builder.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true);
    match builder.build() {
        Ok(window) => {
            let _ = window.set_focus();
            let app = app.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::Destroyed = event {
                    in_dock(&app, false);
                }
            });
        }
        Err(error) => eprintln!("the dashboard could not open: {error}"),
    }
}

/// On macOS the app is in the Dock only while it has a window there.
fn in_dock(app: &AppHandle, there: bool) {
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(if there { tauri::ActivationPolicy::Regular } else { tauri::ActivationPolicy::Accessory });
    #[cfg(not(target_os = "macos"))]
    let _ = (app, there);
}

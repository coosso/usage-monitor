//! The shell: the tray icon, the windows and the clock. What the app knows
//! and does is in the engine (engine/) and the pages (ui/).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod beat;
mod dashboard;
mod engine;
mod tray;

use std::path::Path;

use serde_json::{Value, json};
use tauri::{AppHandle, Manager, RunEvent, WebviewWindow, async_runtime::spawn_blocking};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_opener::OpenerExt;

/// Said by the system when it opens the app at login: no window then.
const AT_LOGIN: &str = "--at-login";

/// Runs one of the engine's jobs for a page; the page reads the answer.
#[tauri::command]
async fn job(app: AppHandle, name: String, options: Value) -> Result<String, String> {
    spawn_blocking(move || engine::run(&app, &name, &options)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn tick(window: WebviewWindow, options: Value) -> Result<String, String> {
    spawn_blocking(move || beat::run(window.app_handle(), options, Some(window.label()))).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn shell_info(app: AppHandle) -> Value {
    json!({
        "platform": std::env::consts::OS,
        "version": app.package_info().version.to_string(),
        "locale": sys_locale::get_locale(),
        "autostart": app.autolaunch().is_enabled().ok(),
    })
}

#[tauri::command]
fn set_autostart(app: AppHandle, on: bool) -> Result<bool, String> {
    let autostart = app.autolaunch();
    if on { autostart.enable() } else { autostart.disable() }.map_err(|e| e.to_string())?;
    autostart.is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
async fn open_dashboard(app: AppHandle, page: String) {
    dashboard::open(&app, Some(&page));
}

#[tauri::command]
fn hide_panel(app: AppHandle) {
    if let Some(panel) = app.get_webview_window(tray::PANEL) {
        tray::close(&panel);
    }
}

#[tauri::command]
fn fit_panel(app: AppHandle, height: f64) {
    tray::fit(&app, height);
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

/// Shows an exported report in the Finder or Explorer.
#[tauri::command]
fn reveal(app: AppHandle, path: String) -> Result<(), String> {
    if Path::new(&path).extension().is_none_or(|ending| ending != "html") {
        return Err("Only a report can be shown".into());
    }
    app.opener().reveal_item_in_dir(path).map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _| {
            #[cfg(debug_assertions)]
            if _args.iter().any(|arg| arg == "--panel") {
                return tray::toggle_at_icon(app);
            }
            dashboard::open(app, None);
        }))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![AT_LOGIN])))
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![job, tick, shell_info, set_autostart, open_dashboard, hide_panel, fit_panel, quit, reveal])
        .setup(|app| {
            let app = app.handle();
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory)?;
            tray::build(app)?;
            beat::start(app);
            if !std::env::args().any(|arg| arg == AT_LOGIN) {
                dashboard::open(app, None);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("the app could not start")
        .run(|app, event| match event {
            // Closing the last window leaves the tray; only Quit ends the app.
            RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => dashboard::open(app, None),
            _ => {
                let _ = app;
            }
        });
}

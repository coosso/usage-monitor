//! The icon in the menu bar or tray, and the panel that opens from it.

use std::{
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use serde_json::Value;
use tauri::{
    AppHandle, Manager, PhysicalPosition, Rect, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry,
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

use crate::{beat, dashboard};

pub const PANEL: &str = "panel";
const ID: &str = "tray";
const PANEL_SIZE: (f64, f64) = (392.0, 640.0);
const MARGIN: f64 = 6.0;
/// A click on the icon takes the focus from an open panel, which hides it,
/// before the click itself arrives: that click is meant to close it.
const SAME_CLICK: Duration = Duration::from_millis(300);
/// A hidden panel opens at once, but keeps a web view in memory.
const KEEP_HIDDEN: Duration = Duration::from_secs(60);

struct Tray {
    hidden_at: Mutex<Option<Instant>>,
    items: [(&'static str, MenuItem<Wry>); 4],
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &'static str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>).map(|item| (id, item));
    let items = [item("dashboard", "Open dashboard")?, item("refresh", "Refresh")?, item("settings", "Settings…")?, item("quit", "Quit")?];
    let line = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&items[0].1, &items[1].1, &items[2].1, &line, &items[3].1])?;
    app.manage(Tray { hidden_at: Mutex::new(None), items });

    let tray = TrayIconBuilder::with_id(ID);
    // The menu bar draws a template in its own colour; a taskbar can be light or dark.
    #[cfg(target_os = "macos")]
    let tray = tray.icon_templated(Image::from_bytes(include_bytes!("../icons/tray-template.png"))?);
    #[cfg(not(target_os = "macos"))]
    let tray = tray.icon(Image::from_bytes(include_bytes!("../icons/tray.png"))?);
    tray
        .tooltip("Usage Monitor")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "dashboard" => dashboard::open(app, None),
            "settings" => dashboard::open(app, Some("settings")),
            "refresh" => beat::soon(app, true),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, .. } = event {
                toggle(tray.app_handle(), rect);
            }
        })
        .build(app)?;
    Ok(())
}

/// Shows what the engine says of the moment: `{ title, tooltip, menu }`.
pub fn show(app: &AppHandle, words: &Value) {
    let Some(tray) = app.tray_by_id(ID) else { return };
    // An empty title would keep its place in the menu bar.
    let _ = tray.set_title(words["title"].as_str().filter(|title| !title.is_empty()));
    let _ = tray.set_tooltip(words["tooltip"].as_str().map(limited));
    for (id, item) in &app.state::<Tray>().items {
        if let Some(text) = words["menu"][*id].as_str() {
            let _ = item.set_text(text);
        }
    }
}

/// Windows shows at most 127 UTF-16 units of a tooltip.
fn limited(text: &str) -> String {
    let limit = if cfg!(windows) { 127 } else { 1000 };
    let mut units = 0;
    text.chars().take_while(|c| { units += c.len_utf16(); units <= limit }).collect()
}

fn toggle(app: &AppHandle, icon: Rect) {
    let tray = app.state::<Tray>();
    if tray.hidden_at.lock().unwrap().is_some_and(|at| at.elapsed() < SAME_CLICK) {
        return;
    }
    let panel = match app.get_webview_window(PANEL) {
        Some(panel) if panel.is_visible().unwrap_or(false) => return hide(&panel),
        Some(panel) => panel,
        None => match create(app) {
            Ok(panel) => panel,
            Err(error) => return eprintln!("the panel could not open: {error}"),
        },
    };
    place(&panel, icon);
    let _ = panel.show();
    let _ = panel.set_focus();
    *tray.hidden_at.lock().unwrap() = None;
}

fn create(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let builder = WebviewWindowBuilder::new(app, PANEL, WebviewUrl::App("ui/index.html?view=panel".into()))
        .title("Usage Monitor")
        .inner_size(PANEL_SIZE.0, PANEL_SIZE.1)
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false);
    // Windows rounds the corners itself; on macOS the page does (ui/style.css).
    #[cfg(target_os = "macos")]
    let builder = builder.transparent(true);
    let panel = builder.build()?;
    let handle = panel.clone();
    panel.on_window_event(move |event| {
        if let WindowEvent::Focused(false) = event {
            hide(&handle);
        }
    });
    Ok(panel)
}

/// Hides the panel, and lets go of it when it is not wanted again soon.
pub fn hide(panel: &WebviewWindow) {
    let _ = panel.hide();
    let at = Instant::now();
    let app = panel.app_handle().clone();
    *app.state::<Tray>().hidden_at.lock().unwrap() = Some(at);
    thread::spawn(move || {
        thread::sleep(KEEP_HIDDEN);
        if *app.state::<Tray>().hidden_at.lock().unwrap() == Some(at) {
            if let Some(panel) = app.get_webview_window(PANEL) {
                let _ = panel.destroy();
            }
        }
    });
}

/// Puts the panel by the icon: below it under a menu bar, above it over a taskbar, all on its screen.
fn place(panel: &WebviewWindow, icon: Rect) {
    let app = panel.app_handle();
    let at = icon.position.to_physical::<f64>(1.0);
    let Ok(Some(monitor)) = app.monitor_from_point(at.x, at.y) else { return };
    let scale = monitor.scale_factor();
    let size = icon.size.to_physical::<f64>(1.0);
    let (width, height, margin) = (PANEL_SIZE.0 * scale, PANEL_SIZE.1 * scale, MARGIN * scale);
    let area = monitor.work_area();
    let (left, top) = (area.position.x as f64, area.position.y as f64);
    let (right, bottom) = (left + area.size.width as f64, top + area.size.height as f64);
    let x = (at.x + size.width / 2.0 - width / 2.0).min(right - width - margin).max(left + margin);
    let above = at.y > (top + bottom) / 2.0;
    let y = if above { at.y.min(bottom) - height - margin } else { (at.y + size.height).max(top) + margin };
    let _ = panel.set_position(PhysicalPosition::new(x, y.max(top)));
}

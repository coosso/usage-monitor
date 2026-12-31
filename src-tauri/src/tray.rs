//! The item in the menu bar or tray, and the panel that opens from it: as
//! Herdr's menu bar does it, the use of today and of all time in words, and a
//! panel right below them that is as tall as what it shows.

use std::{
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use serde_json::Value;
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Rect, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent, Wry,
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent},
};

use crate::{beat, dashboard};

pub const PANEL: &str = "panel";
const ID: &str = "tray";
const WIDTH: f64 = 376.0;
const FIRST_HEIGHT: f64 = 496.0;
const MIN_HEIGHT: f64 = 120.0;
/// Between the menu bar and the panel, and between the panel and the screen's edges.
const GAP: f64 = 4.0;
const EDGE: f64 = 8.0;
/// A click on the item can take the focus from an open panel, which hides it,
/// before the click itself arrives: that click is meant to close it.
const SAME_CLICK: Duration = Duration::from_millis(300);
/// A page that has to wait for its first data is shown all the same.
const PATIENCE: Duration = Duration::from_millis(500);
/// A hidden panel opens at once, but keeps a web view in memory.
const KEEP_HIDDEN: Duration = Duration::from_secs(5 * 60);

struct Tray {
    items: [(&'static str, MenuItem<Wry>); 4],
    panel: Mutex<Panel>,
}

struct Panel {
    icon: Rect,
    height: f64,
    /// Made, but not shown before its page has something to show.
    opening: bool,
    hidden_at: Option<Instant>,
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &'static str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>).map(|item| (id, item));
    let items = [
        item("dashboard", "Open dashboard")?,
        item("refresh", "Refresh")?,
        item("settings", "Settings…")?,
        item("quit", "Quit")?,
    ];
    let line = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&items[0].1, &items[1].1, &items[2].1, &line, &items[3].1])?;
    let panel = Panel { icon: Rect::default(), height: FIRST_HEIGHT, opening: false, hidden_at: None };
    app.manage(Tray { items, panel: Mutex::new(panel) });

    let tray = TrayIconBuilder::with_id(ID)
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
    set_title(&tray, None)
}

/// Shows what the engine says of the moment: `{ title, tooltip, menu }`.
pub fn show(app: &AppHandle, words: &Value) {
    let Some(tray) = app.tray_by_id(ID) else { return };
    let _ = set_title(&tray, words["title"].as_str().filter(|title| !title.is_empty()));
    let _ = tray.set_tooltip(words["tooltip"].as_str().map(limited));
    for (id, item) in &app.state::<Tray>().items {
        if let Some(text) = words["menu"][*id].as_str() {
            let _ = item.set_text(text);
        }
    }
}

/// In the menu bar the words stand alone, and the icon only when there are none.
#[cfg(target_os = "macos")]
fn set_title(tray: &TrayIcon, title: Option<&str>) -> tauri::Result<()> {
    let icon = Image::from_bytes(include_bytes!("../icons/tray-template.png"))?;
    tray.set_icon_templated(title.is_none().then_some(icon))?;
    tray.set_title(title)
}

/// A taskbar has no place for words: they are in the tooltip.
#[cfg(not(target_os = "macos"))]
fn set_title(tray: &TrayIcon, _title: Option<&str>) -> tauri::Result<()> {
    tray.set_icon(Some(Image::from_bytes(include_bytes!("../icons/tray.png"))?))
}

/// Windows shows at most 127 UTF-16 units of a tooltip.
fn limited(text: &str) -> String {
    let limit = if cfg!(windows) { 127 } else { 1000 };
    let mut units = 0;
    text.chars()
        .take_while(|c| {
            units += c.len_utf16();
            units <= limit
        })
        .collect()
}

// ---- The panel ----

fn toggle(app: &AppHandle, icon: Rect) {
    let tray = app.state::<Tray>();
    let open = app.get_webview_window(PANEL);
    if let Some(panel) = &open
        && panel.is_visible().unwrap_or(false)
    {
        return close(panel);
    }
    {
        let mut state = tray.panel.lock().unwrap();
        if state.hidden_at.is_some_and(|at| at.elapsed() < SAME_CLICK) {
            return;
        }
        state.icon = icon;
        state.hidden_at = None;
        state.opening = open.is_none();
    }
    match open {
        Some(panel) => reveal(&panel),
        None => {
            if let Err(error) = create(app) {
                eprintln!("the panel could not open: {error}");
            }
        }
    }
}

/// The same from the command line, to try the panel without a pointer.
#[cfg(debug_assertions)]
pub fn toggle_at_icon(app: &AppHandle) {
    if let Some(Ok(Some(icon))) = app.tray_by_id(ID).map(|tray| tray.rect()) {
        toggle(app, icon);
    }
}

fn create(app: &AppHandle) -> tauri::Result<()> {
    let builder = WebviewWindowBuilder::new(app, PANEL, WebviewUrl::App("ui/index.html?view=panel".into()))
        .title("Usage Monitor")
        .inner_size(WIDTH, FIRST_HEIGHT)
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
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
    thread::spawn(move || {
        thread::sleep(PATIENCE);
        let late = std::mem::take(&mut panel.state::<Tray>().panel.lock().unwrap().opening);
        if late {
            reveal(&panel);
        }
    });
    Ok(())
}

/// The page says how tall what it shows is; a new panel is shown now that it can be.
pub fn fit(app: &AppHandle, height: f64) {
    let Some(panel) = app.get_webview_window(PANEL) else { return };
    let opening = {
        let tray = app.state::<Tray>();
        let mut state = tray.panel.lock().unwrap();
        state.height = height;
        std::mem::take(&mut state.opening)
    };
    if opening { reveal(&panel) } else { place(&panel) }
}

fn reveal(panel: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    let _ = panel.app_handle().show();
    place(panel);
    let _ = panel.show();
    let _ = panel.set_focus();
}

/// Hides the panel, and lets go of it when it is not wanted again soon.
fn hide(panel: &WebviewWindow) {
    let app = panel.app_handle().clone();
    let at = Instant::now();
    {
        let tray = app.state::<Tray>();
        let mut state = tray.panel.lock().unwrap();
        if state.opening {
            return;
        }
        state.hidden_at = Some(at);
    }
    let _ = panel.hide();
    thread::spawn(move || {
        thread::sleep(KEEP_HIDDEN);
        if app.state::<Tray>().panel.lock().unwrap().hidden_at == Some(at)
            && let Some(panel) = app.get_webview_window(PANEL)
        {
            let _ = panel.destroy();
        }
    });
}

/// Closes the panel for a person who is done with it, not on to something
/// else: on macOS the app they came from gets the keyboard back.
pub fn close(panel: &WebviewWindow) {
    hide(panel);
    #[cfg(target_os = "macos")]
    if panel.get_webview_window(dashboard::MAIN).is_none() {
        let _ = panel.app_handle().hide();
    }
}

/// Sizes the panel to its page and puts it by the icon.
fn place(panel: &WebviewWindow) {
    let app = panel.app_handle();
    let (icon, height) = {
        let tray = app.state::<Tray>();
        let state = tray.panel.lock().unwrap();
        (Area::of(state.icon), state.height)
    };
    let (x, y) = (icon.x + icon.width / 2.0, icon.y + icon.height / 2.0);
    let monitor = app.monitor_from_point(x, y).ok().flatten().or_else(|| app.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else { return };
    let free = monitor.work_area();
    let screen = Area {
        x: free.position.x.into(),
        y: free.position.y.into(),
        width: free.size.width.into(),
        height: free.size.height.into(),
    };
    let area = beside(icon, screen, height, monitor.scale_factor());
    let _ = panel.set_size(PhysicalSize::new(area.width, area.height));
    let _ = panel.set_position(PhysicalPosition::new(area.x, area.y));
}

/// A part of the screen, in physical pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Area {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Area {
    fn of(rect: Rect) -> Self {
        let position = rect.position.to_physical::<f64>(1.0);
        let size = rect.size.to_physical::<f64>(1.0);
        Self { x: position.x, y: position.y, width: size.width, height: size.height }
    }
}

/// Where a panel of `height` goes: centred under the icon below a menu bar,
/// or at the bottom above a taskbar, and always on its screen.
fn beside(icon: Area, screen: Area, height: f64, scale: f64) -> Area {
    let (gap, edge) = (GAP * scale, EDGE * scale);
    let (right, bottom) = (screen.x + screen.width, screen.y + screen.height);
    let width = WIDTH * scale;
    let height = (height * scale).min(screen.height - gap - edge).max(MIN_HEIGHT * scale);
    let x = (icon.x + (icon.width - width) / 2.0).min(right - width - edge).max(screen.x + edge);
    let y = if icon.y > screen.y + screen.height / 2.0 {
        bottom - edge - height
    } else {
        (icon.y + icon.height).max(screen.y) + gap
    };
    Area { x: x.round(), y: y.round(), width: width.round(), height: height.round() }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MENU_BAR: f64 = 74.0;
    const SCREEN: Area = Area { x: 0.0, y: MENU_BAR, width: 2940.0, height: 1912.0 - MENU_BAR };

    fn icon(x: f64, y: f64) -> Area {
        Area { x, y, width: 240.0, height: MENU_BAR }
    }

    #[test]
    fn hangs_centred_right_under_the_menu_bar() {
        let area = beside(icon(1400.0, 0.0), SCREEN, 471.0, 2.0);
        assert_eq!(area, Area { x: 1144.0, y: 82.0, width: 752.0, height: 942.0 });
    }

    #[test]
    fn stays_on_the_screen_beside_its_edges() {
        assert_eq!(beside(icon(2700.0, 0.0), SCREEN, 471.0, 2.0).x, 2940.0 - 752.0 - 16.0);
        assert_eq!(beside(icon(-50.0, 0.0), SCREEN, 471.0, 2.0).x, 16.0);
        let tall = beside(icon(1400.0, 0.0), SCREEN, 5000.0, 2.0);
        assert_eq!(tall.y + tall.height, 1912.0 - 16.0);
    }

    #[test]
    fn stands_on_a_taskbar_and_grows_upwards() {
        let screen = Area { x: 0.0, y: 0.0, width: 1920.0, height: 1032.0 };
        let (short, tall) = (beside(icon(1700.0, 1040.0), screen, 300.0, 1.0), beside(icon(1700.0, 1040.0), screen, 600.0, 1.0));
        assert_eq!((short.y + short.height, tall.y + tall.height), (1024.0, 1024.0));
    }

    #[test]
    fn follows_the_icon_to_another_screen() {
        let left = Area { x: -1920.0, y: 25.0, width: 1920.0, height: 1055.0 };
        let area = beside(Area { x: -300.0, y: 0.0, width: 120.0, height: 25.0 }, left, 400.0, 1.0);
        assert_eq!((area.x, area.y), (-428.0, 29.0));
    }
}

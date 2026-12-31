//! The heartbeat: the engine records, reads quotas and syncs, and says what
//! the tray shows. It runs by the clock, and when a window asks.

use std::{sync::Mutex, thread, time::Duration};

use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, EventTarget, Manager};

use crate::{engine, tray};

const EVERY: Duration = Duration::from_secs(5 * 60);

/// One at a time: a second one waits, and then finds little left to do.
#[derive(Default)]
struct Running(Mutex<()>);

pub fn start(app: &AppHandle) {
    app.manage(Running::default());
    let app = app.clone();
    thread::spawn(move || {
        loop {
            if let Err(error) = run(&app, json!({}), None) {
                eprintln!("heartbeat: {error}");
            }
            thread::sleep(EVERY);
        }
    });
}

/// Runs one from the menu, without waiting for it.
pub fn soon(app: &AppHandle, force: bool) {
    let app = app.clone();
    thread::spawn(move || run(&app, json!({ "force": force }), None));
}

/// Runs one and tells every window but the one that asked. Blocks.
pub fn run(app: &AppHandle, mut options: Value, asked_by: Option<&str>) -> Result<String, String> {
    options["system"] = sys_locale::get_locale().unwrap_or_default().into();
    let text = {
        let running = app.state::<Running>();
        let _one = running.0.lock().unwrap_or_else(|held| held.into_inner());
        engine::run(app, "tick", &options)?
    };
    let answer: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    if answer["ok"] == true {
        tray::show(app, &answer["tray"]);
        let _ = app.emit_filter("ticked", &text, |target| match target {
            EventTarget::WebviewWindow { label } => Some(label.as_str()) != asked_by,
            _ => true,
        });
    }
    Ok(text)
}

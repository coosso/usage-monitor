//! Runs the engine's jobs: `engine/worker.mjs` in the bundled Node, one
//! process per job, so that nothing of it stays in memory between jobs.

use std::{
    io::{Read, Write},
    path::PathBuf,
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use serde_json::Value;
use tauri::{AppHandle, Manager};

/// Signing in to an account waits for a person in a browser; all else is quick.
const TIMEOUT: Duration = Duration::from_secs(120);
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(240);
const POLL: Duration = Duration::from_millis(20);

fn paths(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let resources = app.path().resource_dir().map_err(|e| e.to_string())?;
    let node = resources.join("runtime").join(if cfg!(windows) { "node.exe" } else { "node" });
    Ok((node, resources.join("app").join("engine").join("worker.mjs")))
}

/// Runs a job and gives back its answer as the JSON text it wrote. Blocks.
pub fn run(app: &AppHandle, job: &str, options: &Value) -> Result<String, String> {
    let (node, worker) = paths(app)?;
    let mut command = Command::new(node);
    command
        .arg("--no-warnings")
        .arg(worker)
        .arg(job)
        .env_remove("NODE_OPTIONS")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command.spawn().map_err(|e| format!("The engine could not start: {e}"))?;

    // The options go over stdin, so a password never shows in the process list.
    let mut stdin = child.stdin.take().expect("stdin is piped");
    let input = options.to_string();
    let writer = thread::spawn(move || stdin.write_all(input.as_bytes()));
    let mut stdout = child.stdout.take().expect("stdout is piped");
    let out = thread::spawn(move || {
        let mut text = String::new();
        stdout.read_to_string(&mut text).map(|_| text)
    });
    let mut stderr = child.stderr.take().expect("stderr is piped");
    let err = thread::spawn(move || {
        let mut text = String::new();
        let _ = stderr.read_to_string(&mut text);
        text
    });

    let sign_in = job == "agy" && options["action"] == "add";
    let end = Instant::now() + if sign_in { SIGN_IN_TIMEOUT } else { TIMEOUT };
    while child.try_wait().map_err(|e| e.to_string())?.is_none() {
        if Instant::now() > end {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("{job} took too long"));
        }
        thread::sleep(POLL);
    }
    let _ = writer.join();
    let text = out.join().ok().and_then(Result::ok).unwrap_or_default();
    if text.trim().is_empty() {
        let said = err.join().unwrap_or_default();
        return Err(said.trim().lines().last().unwrap_or("The engine gave no answer").to_owned());
    }
    Ok(text)
}

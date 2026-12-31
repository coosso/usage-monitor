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

/// Tauri names the app's folder on Windows with `\\?\` in front, and Node
/// starts no script from a path like that.
fn plain(path: PathBuf) -> PathBuf {
    match path.to_str().and_then(|text| text.strip_prefix(r"\\?\")) {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => rest.into(),
        _ => path,
    }
}

fn paths(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let resources = plain(app.path().resource_dir().map_err(|e| e.to_string())?);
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_apps_folder_as_node_can_read_it() {
        let plainly = |path: &str| plain(path.into()).to_str().unwrap().to_owned();
        assert_eq!(plainly(r"\\?\C:\Users\me\Usage Monitor"), r"C:\Users\me\Usage Monitor");
        assert_eq!(plainly(r"\\?\UNC\server\share"), r"\\?\UNC\server\share");
        assert_eq!(plainly("/Applications/Usage Monitor.app"), "/Applications/Usage Monitor.app");
    }
}

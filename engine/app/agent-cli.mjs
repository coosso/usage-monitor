// Asks the agents' own commands for their quota. Node alone, so it works the
// same on Windows, where there may be no shell script to run.
import { execFile, spawn } from "node:child_process";
import { closeSync, openSync, statSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NOT_FOUND_EXIT_CODE } from "../limits/lib/fetch-state.js";

const POLL_MS = 200;
const SNAPSHOT_DAYS = 14;
const NEWEST_LOGS = 30;
const LOG_TAIL_BYTES = 4 * 1024 * 1024;

const NOT_FOUND = { code: NOT_FOUND_EXIT_CODE, stdout: "" };

/** A command's file, looked up as a shell would; on Windows npm installs a .cmd. */
export function findCommand(name, { env = process.env, platform = process.platform } = {}) {
  const endings = platform === "win32" ? [".exe", ".cmd", ".bat"] : [""];
  for (const dir of (env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean)) {
    for (const ending of endings) {
      const file = path.join(dir, `${name}${ending}`);
      const info = statSync(file, { throwIfNoEntry: false });
      if (info?.isFile() && (platform === "win32" || info.mode & 0o111)) return file;
    }
  }
  return null;
}

/** Windows' own tool by its full path, as PATH need not name its folder. */
const TASKKILL = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");

/**
 * Ends a command with what it started: on Windows a .cmd runs in a shell that
 * would leave it behind. Whatever becomes of it, nothing here waits for it.
 */
function end(child) {
  if (process.platform === "win32") execFile(TASKKILL, ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true }, () => {});
  else child.kill();
  child.stdout.destroy();
  child.stdin?.destroy();
  child.unref();
}

/**
 * Runs a command until it prints a line `found` accepts, and resolves to that
 * line, or null. It then has `graceMs` to end by itself: it may still be
 * saving a refreshed sign-in. Time is counted in steps while awake, so that
 * waking from sleep doesn't end it at once.
 */
export function ask(file, args, { stdin, found, timeoutMs, graceMs, env = process.env }) {
  return new Promise((resolve) => {
    const shell = /\.(cmd|bat)$/i.test(file);
    const child = spawn(shell ? `"${file}"` : file, args, {
      env, shell, windowsHide: true, stdio: [stdin.fd ?? "pipe", "pipe", "ignore"],
    });
    let text = "";
    let line = null;
    let left = Math.ceil(timeoutMs / POLL_MS);
    const settle = () => {
      clearInterval(timer);
      resolve(line);
    };
    const timer = setInterval(() => {
      left -= 1;
      if (left > 0) return;
      end(child);
      settle();
    }, POLL_MS);
    child.on("error", settle);
    child.on("close", () => {
      if (line == null && found(text)) line = text;
      settle();
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      text += chunk;
      const lines = text.split("\n");
      text = lines.pop();
      if (line != null) return;
      line = lines.find(found) ?? null;
      if (line == null) return;
      left = Math.ceil(graceMs / POLL_MS) + 1;
      child.stdin?.end();
    });
    if (stdin.text) {
      child.stdin.on("error", () => {}); // it ended first: "close" says so
      child.stdin.write(stdin.text);
    }
  });
}

const CLAUDE_REQUEST = '{"type":"control_request","request_id":"usage-monitor","request":{"subtype":"get_usage","skip_behaviors":true}}';

export async function askClaude({ timeoutMs = 20_000, graceMs = 5000 } = {}) {
  const file = findCommand("claude");
  if (!file) return NOT_FOUND;
  // From a file, not a pipe: Claude reads it to its end and then finishes.
  const dir = mkdtempSync(path.join(os.tmpdir(), "usage-monitor-"));
  const request = path.join(dir, "request");
  writeFileSync(request, `${CLAUDE_REQUEST}\n`);
  const fd = openSync(request, "r");
  try {
    const line = await ask(file, [
      "-p", "--safe-mode", "--no-session-persistence", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    ], { stdin: { fd }, found: (text) => text.includes('"control_response"'), timeoutMs, graceMs });
    return { code: line ? 0 : 1, stdout: line ?? "" };
  } finally {
    closeSync(fd);
    rmSync(dir, { recursive: true, force: true });
  }
}

const CODEX_REQUESTS = [
  { jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "usage-monitor", version: "1.0" } } },
  { jsonrpc: "2.0", method: "initialized" },
  { jsonrpc: "2.0", id: 2, method: "account/rateLimits/read", params: {} },
].map((message) => `${JSON.stringify(message)}\n`).join("");

/** The quota Codex last wrote to a session log, for when its app server doesn't answer. */
async function loggedSnapshot(sessions) {
  const since = Date.now() - SNAPSHOT_DAYS * 86400_000;
  const names = await readdir(sessions, { recursive: true }).catch(() => []);
  const logs = (await Promise.all(names.filter((name) => name.endsWith(".jsonl")).map(async (name) => {
    const file = path.join(sessions, name);
    const info = await stat(file).catch(() => null);
    return info && info.mtimeMs >= since ? { file, size: info.size, at: info.mtimeMs } : null;
  }))).filter(Boolean).sort((a, b) => b.at - a.at).slice(0, NEWEST_LOGS);
  for (const { file, size } of logs) {
    const handle = await open(file);
    try {
      const { buffer, bytesRead } = await handle.read({ position: Math.max(0, size - LOG_TAIL_BYTES), buffer: Buffer.alloc(Math.min(size, LOG_TAIL_BYTES)) });
      const line = buffer.toString("utf8", 0, bytesRead).split("\n").findLast((text) => text.startsWith("{") && text.includes('"rate_limits":{'));
      if (line) return `{"snapshot":${line}}`;
    } finally {
      await handle.close();
    }
  }
  return null;
}

export async function askCodex({ home, timeoutMs = 15_000, graceMs = 2000 } = {}) {
  const file = findCommand("codex");
  if (!file) return NOT_FOUND;
  const line = await ask(file, ["app-server"], { stdin: { text: CODEX_REQUESTS }, found: (text) => text.includes('"id":2'), timeoutMs, graceMs })
    ?? await loggedSnapshot(path.join(process.env.CODEX_HOME || path.join(home, ".codex"), "sessions"));
  return { code: line ? 0 : 1, stdout: line ?? "" };
}

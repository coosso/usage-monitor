#!/usr/bin/env node
// Serves the window to a browser on this computer, with the engine behind it:
//   npm run dev            its own invented data, in a folder of its own
//   npm run dev -- --real  the real ledger
import { createServer } from "node:http";
import { rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { demoHome } from "./demo-data.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.PORT) || 4317;
// The app's own rules for its pages, so that what they forbid shows here too.
const { app: { security } } = JSON.parse(await readFile(path.join(root, "src-tauri/tauri.conf.json"), "utf8"));
const POLICY = security.csp.replace(/connect-src [^;]*/, "connect-src 'self'");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };

const home = process.argv.includes("--real") ? null : await demoHome();
const env = home ? { ...process.env, HOME: home, USERPROFILE: home, USAGE_MONITOR_DATA: path.join(home, "data"), USAGE_MONITOR_KEYCHAIN: "off", PATH: "" } : process.env;

if (home) {
  process.on("exit", () => rmSync(home, { recursive: true, force: true }));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit());
}

function runJob(name, body) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--no-warnings", path.join(root, "engine/worker.mjs"), name], { env, stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { out += chunk; });
    child.on("close", () => resolve(out));
    child.stdin.end(body);
  });
}

createServer(async (request, response) => {
  const { pathname } = new URL(request.url, "http://localhost");
  // Only this computer's own pages may ask: a page elsewhere would name another host or origin.
  const { host, origin } = request.headers;
  if (!/^(localhost|127\.0\.0\.1):\d+$/.test(host ?? "") || (origin && new URL(origin).host !== host)) return response.writeHead(403).end();
  if (request.method === "POST" && pathname.startsWith("/job/")) {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    response.setHeader("content-type", "application/json");
    return response.end(await runJob(pathname.slice(5), Buffer.concat(chunks)));
  }
  if (pathname === "/") return response.writeHead(302, { location: "/ui/index.html" }).end();
  const file = path.join(root, decodeURIComponent(pathname));
  if (!/^\/(ui|engine)\//.test(pathname) || !file.startsWith(root + path.sep)) return response.writeHead(404).end();
  try {
    response.setHeader("content-type", TYPES[path.extname(file)] ?? "application/octet-stream");
    response.setHeader("cache-control", "no-store");
    response.setHeader("content-security-policy", POLICY);
    return response.end(await readFile(file));
  } catch {
    return response.writeHead(404).end();
  }
}).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}/ui/index.html${home ? `  (invented data in ${home})` : ""}`));

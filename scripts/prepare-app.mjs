#!/usr/bin/env node
// Puts together what the app carries besides its own binary: the pages with
// the modules they share with the engine (dist/), and a Node to run the
// engine (src-tauri/runtime/).
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmod, copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { modulesOf } from "../engine/app/export.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const runtime = path.join(root, "src-tauri", "runtime");

// ---- Pages ----

await rm(dist, { recursive: true, force: true });
for (const name of [...(await modulesOf("ui/main.js")).keys(), "ui/index.html", "ui/style.css"]) {
  await mkdir(path.dirname(path.join(dist, name)), { recursive: true });
  await copyFile(path.join(root, name), path.join(dist, name));
}
await cp(path.join(root, "engine", "logos"), path.join(dist, "engine", "logos"), { recursive: true });

// ---- Node ----

/** The version, and the archives' SHA-256 as nodejs.org lists them (SHASUMS256.txt). */
const { version, archives } = JSON.parse(await readFile(path.join(root, "scripts", "node-runtime.json"), "utf8"));
const target = process.env.TAURI_ENV_TARGET_TRIPLE ?? "";
const platform = target.includes("windows") ? "win" : target.includes("darwin") ? "darwin" : process.platform === "win32" ? "win" : process.platform;
const arch = target.startsWith("x86_64") ? "x64" : target.startsWith("aarch64") ? "arm64" : process.arch;
const name = platform === "win" ? "node.exe" : "node";
const file = path.join(runtime, name);
const mark = path.join(runtime, "version");
const wanted = `${version} ${platform}-${arch}`;

if (!existsSync(file) || (await readFile(mark, "utf8").catch(() => "")) !== wanted) {
  const archive = `node-${version}-${platform}-${arch}.${platform === "win" ? "zip" : "tar.gz"}`;
  if (!archives[archive]) throw new Error(`No Node for ${platform}-${arch} in scripts/node-runtime.json`);
  console.log(`Fetching ${archive}`);
  const response = await fetch(`https://nodejs.org/dist/${version}/${archive}`);
  if (!response.ok) throw new Error(`nodejs.org answered ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const sum = createHash("sha256").update(bytes).digest("hex");
  if (sum !== archives[archive]) throw new Error(`${archive} is not the file that was expected: ${sum}`);
  const work = path.join(os.tmpdir(), `usage-monitor-node-${process.pid}`);
  await mkdir(work, { recursive: true });
  await writeFile(path.join(work, archive), bytes);
  const folder = archive.replace(/\.(zip|tar\.gz)$/, "");
  const inside = platform === "win" ? `${folder}/node.exe` : `${folder}/bin/node`;
  execFileSync("tar", ["-xf", archive, inside, `${folder}/LICENSE`], { cwd: work }); // Windows' own tar reads zip files too
  await rm(runtime, { recursive: true, force: true });
  await mkdir(runtime, { recursive: true });
  await copyFile(path.join(work, inside), file);
  await copyFile(path.join(work, folder, "LICENSE"), path.join(runtime, "LICENSE-node"));
  await rm(work, { recursive: true, force: true });
  if (platform === "darwin") {
    // Without its debug symbols it is a fifth smaller; that breaks its signature, so it gets a new one.
    await chmod(file, 0o755);
    execFileSync("strip", ["-x", file], { stdio: "ignore" });
    execFileSync("codesign", ["--force", "--sign", process.env.APPLE_SIGNING_IDENTITY || "-", "--options", "runtime", "--entitlements", path.join(root, "src-tauri", "node.entitlements"), file], { stdio: "inherit" });
  }
  await writeFile(mark, wanted);
}
console.log(`Ready: dist/, Node ${wanted}`);

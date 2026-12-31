// The app's own layer: its jobs, the quota readers and the quota cards.
process.env.TZ = "UTC";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { askClaude, askCodex } from "../engine/app/agent-cli.mjs";
import { contextOf, withLedger } from "../engine/app/context.mjs";
import { refreshQuotas } from "../engine/app/quota.mjs";
import { loadPrefs } from "../engine/app/settings.mjs";
import { trayOf } from "../engine/app/tray.mjs";
import { createEventWriter, ensureLocalMachine, openLedger } from "../engine/ledger/schema.mjs";
import { quotaCards, tightest } from "../engine/limits/lib/cards.js";
import claude from "../engine/limits/providers/claude.js";
import codex from "../engine/limits/providers/codex.js";
import { runJob } from "../engine/worker.mjs";
import { NOW, read } from "./_util.js";
import { startWebdav } from "./_webdav.mjs";

const DAY = 86400_000;

function folder(t, name) {
  const dir = mkdtempSync(path.join(os.tmpdir(), `um-${name}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

function computer(t, name, tokens = 1000) {
  const home = folder(t, "app");
  const dataDir = path.join(home, "data");
  const db = openLedger(path.join(dataDir, "ledger.db"));
  const { machineId } = ensureLocalMachine(db, { displayName: name });
  createEventWriter(db).upsert({
    eventId: `claude:${name}`, machineId, tsMs: Date.now() - DAY, harness: "claude", provider: "anthropic", model: "claude-opus-5",
    sessionId: "s", project: "/Users/demo/orbit", inputTokens: tokens, outputTokens: 10, source: "native",
  });
  db.close();
  return { home, dataDir, run: (job, options = {}) => runJob(job, options, { home, dataDir }) };
}

const server = async (t) => {
  const dav = await startWebdav();
  t.after(() => dav.close());
  return dav;
};
const account = (dav, machine) => ({ url: dav.url, username: dav.username, password: dav.password, machine, enabled: true });

describe("jobs", () => {
  it("sends a view once, then only what moved, and keeps the last one to show at once", async (t) => {
    const mac = computer(t, "Mac");
    assert.deepEqual(await mac.run("cached-view"), { view: null });
    const first = await mac.run("view");
    assert.deepEqual(first.rows.map((r) => r.tokens.total), [1010]);
    assert.equal(first.rows[0].cost, undefined); // nothing is sent for zero
    assert.deepEqual(first.devices.map((d) => [d.name, d.local]), [["Mac", true]]);
    assert.deepEqual([first.sync.url, first.sync.hasPassword, first.sync.enabled], ["", false, false]);
    const again = await mac.run("view", { known: first.stamp });
    assert.equal(again.unchanged, true);
    assert.equal(again.rows, undefined);
    assert.equal((await mac.run("cached-view")).view.stamp, first.stamp);
  });

  it("notices new use, new settings and a new day's zone", async (t) => {
    const mac = computer(t, "Mac");
    let { stamp } = await mac.run("view");
    const changed = async () => {
      const next = await mac.run("view", { known: stamp });
      const moved = !next.unchanged;
      stamp = next.stamp;
      return moved;
    };
    assert.equal(await changed(), false);
    await withLedger(contextOf(mac), (db) => createEventWriter(db).upsert({
      eventId: "codex:1", machineId: ensureLocalMachine(db).machineId, tsMs: Date.now(), harness: "codex", provider: "openai", model: "gpt", sessionId: "c", inputTokens: 5, source: "native",
    }));
    assert.equal(await changed(), true);
    await mac.run("save-settings", { config: { includeCache: false }, prefs: { tray: "cost" } });
    assert.equal(await changed(), true);
    await mac.run("save-settings", { timeZone: "Asia/Tokyo" });
    assert.equal(await changed(), true);
    process.env.TZ = "UTC";
  });

  it("shares usage between two computers over WebDAV", async (t) => {
    const dav = await server(t);
    const [mac, pc] = [computer(t, "Mac", 1000), computer(t, "PC", 5000)];
    await mac.run("save-sync", { form: account(dav, "Mac") });
    await pc.run("save-sync", { form: account(dav, "PC") });
    await mac.run("sync");
    await pc.run("sync");
    assert.equal((await mac.run("sync")).received, 1);
    const { rows, devices, sync } = await mac.run("view");
    assert.deepEqual(rows.map((r) => [r.machine ?? null, r.tokens.input]).sort(), [["PC", 5000], [null, 1000]].sort());
    assert.deepEqual(devices.map((d) => d.name), ["Mac", "PC"]);
    assert.ok(Date.now() - sync.lastMs < 10_000);
  });

  it("leaves a sync another app just did alone, unless asked to", async (t) => {
    const dav = await server(t);
    const mac = computer(t, "Mac");
    assert.deepEqual(await mac.run("sync"), { skipped: "disabled" });
    assert.deepEqual(await mac.run("sync", { force: true }), { skipped: "not-set-up" });
    await mac.run("save-sync", { form: account(dav, "Mac") });
    await mac.run("sync", { minAgeMs: 60_000 });
    const before = dav.requests.length;
    assert.deepEqual(await mac.run("sync", { minAgeMs: 60_000 }), { skipped: "recent" });
    assert.equal(dav.requests.length, before);
    assert.equal((await mac.run("sync", { minAgeMs: 60_000, force: true })).skipped, undefined);
  });

  it("never hands out the sync password, and sends it to no other server", async (t) => {
    const [dav, other] = [await server(t), await server(t)];
    const mac = computer(t, "Mac");
    const { sync } = await mac.run("save-sync", { form: account(dav, "Mac") });
    assert.equal(sync.hasPassword, true);
    assert.ok(!JSON.stringify([sync, await mac.run("view"), await mac.run("cached-view")]).includes(dav.password));
    await mac.run("save-sync", { form: { machine: "Renamed" } });
    const file = path.join(mac.dataDir, "sync-config.json");
    const saved = JSON.parse(readFileSync(file, "utf8"));
    assert.deepEqual([saved.password, saved.machine, saved.enabled], [dav.password, "Renamed", true]);
    if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
    await assert.rejects(mac.run("check-sync", { form: { url: other.url } }), /WebDAV auth failed/);
    assert.equal((await mac.run("save-sync", { form: { url: other.url } })).sync.hasPassword, false);
  });

  it("refuses addresses it cannot use", async (t) => {
    const mac = computer(t, "Mac");
    for (const [url, reason] of [["ftp://x", "errScheme"], ["https://me:pw@x.test", "errAccount"], ["nonsense", "errAddress"]]) {
      await assert.rejects(mac.run("save-sync", { form: { url } }), { message: reason });
    }
    await assert.rejects(mac.run("check-sync"), { message: "errAddress" });
  });

  it("saves the settings Herdr reads too, and only those it knows", async (t) => {
    const mac = computer(t, "Mac");
    await mac.run("save-settings", {
      config: { includeCache: false, weekStartsOn: 1, profile: { name: "x" } }, sources: { pi: { enabled: false } }, timeZone: "Asia/Tokyo",
      prefs: { theme: "dark", language: "klingon", apiAccounts: { entries: { x: {} } } },
    });
    const { config, timeZone, zone, prefs } = await mac.run("view");
    process.env.TZ = "UTC";
    assert.deepEqual([config.includeCache, config.weekStartsOn, config.profile.name], [false, 1, "Developer"]);
    assert.equal(config.sources.find((s) => s.id === "pi").enabled, false);
    assert.deepEqual([timeZone, zone.id], ["Asia/Tokyo", "Asia/Tokyo"]);
    assert.deepEqual([prefs.theme, prefs.language, prefs.apiAccounts], ["dark", "auto", null]);
    await assert.rejects(mac.run("save-settings", { timeZone: "Mars/Base" }), /time zone/);
  });

  it("keeps API keys in files of their own and never shows them", async (t) => {
    const mac = computer(t, "Mac");
    const keysOf = async () => (await mac.run("view")).apiKeys.filter((k) => k.vendor === "deepseek").map((k) => [k.id, k.name, k.source]);
    await assert.rejects(mac.run("save-key", { vendor: "deepseek" }), { message: "errNoKey" });
    await assert.rejects(mac.run("save-key", { vendor: "../x", key: "k" }), /Unknown provider/);
    await assert.rejects(mac.run("save-key", { vendor: "deepseek", id: "../../x", key: "k" }), /Unknown account/);
    await mac.run("save-key", { vendor: "deepseek", key: "sk-first" });
    await mac.run("save-key", { vendor: "deepseek", key: "sk-second", name: "Work" });
    const [first, second] = await keysOf();
    assert.deepEqual([first, second.slice(1)], [["deepseek", "", "saved"], ["Work", "saved"]]);
    const file = path.join(mac.dataDir, "provider-keys", `${second[0]}.key`);
    assert.equal(readFileSync(file, "utf8"), "sk-second");
    if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
    await mac.run("save-key", { vendor: "deepseek", id: second[0], name: "Office" }); // the key stays
    assert.equal(readFileSync(file, "utf8"), "sk-second");
    assert.ok(!JSON.stringify(await mac.run("view")).includes("sk-"));
    await mac.run("save-key", { vendor: "deepseek", id: second[0], remove: true });
    assert.ok(!existsSync(file));
    assert.deepEqual(await keysOf(), [["deepseek", "", "saved"]]);
  });

  it("answers as a command, and says what went wrong", (t) => {
    const home = folder(t, "cli");
    const run = (job, input = "{}") => JSON.parse(spawnSync(process.execPath, ["--no-warnings", fileURLToPath(new URL("../engine/worker.mjs", import.meta.url)), job], {
      input, encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home, USAGE_MONITOR_DATA: path.join(home, "data") },
    }).stdout);
    assert.equal(run("view").ok, true);
    assert.deepEqual(run("nothing"), { ok: false, error: "Unknown job: nothing" });
    assert.equal(run("constructor").ok, false);
    assert.equal(run("check-sync", '{"form":{"url":"http://127.0.0.1:59998"}}').error, "errNetwork");
  });
});

/** Stands in for an agent's command: a script that Node runs, also from a .cmd as npm installs them. */
function fakeCommand(t, name, script) {
  const dir = folder(t, "bin dir"); // a space, as in "Program Files"
  const file = path.join(dir, `${name}.mjs`);
  writeFileSync(file, script);
  if (process.platform === "win32") writeFileSync(path.join(dir, `${name}.cmd`), `@"${process.execPath}" "${file}" %*\r\n`);
  else {
    writeFileSync(path.join(dir, name), `#!/bin/sh\nexec "${process.execPath}" "${file}" "$@"\n`);
    chmodSync(path.join(dir, name), 0o755);
  }
  const before = process.env.PATH;
  process.env.PATH = dir;
  t.after(() => { process.env.PATH = before; });
  return dir;
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe("asking the agents", () => {
  const REPLY = JSON.stringify({ type: "control_response", response: { subtype: "success", response: { rate_limits: { limits: [{ kind: "session", percent: 12 }] } } } });

  it("lets Claude finish what it does after its answer", async (t) => {
    const dir = fakeCommand(t, "claude", `
      import { readFileSync, writeFileSync } from "node:fs";
      const asked = JSON.parse(readFileSync(0, "utf8"));
      console.log('{"type":"system"}');
      console.log(${JSON.stringify(REPLY)});
      setTimeout(() => writeFileSync(new URL("./saved", import.meta.url), asked.request.subtype + process.argv.length), 600);
    `);
    const { code, stdout } = await askClaude({ graceMs: 5000 });
    assert.deepEqual([code, claude.parse(stdout, NOW).windows[0].percent], [0, 12]);
    assert.equal(readFileSync(path.join(dir, "saved"), "utf8"), "get_usage10");
  });

  it("ends a Claude that hangs, before its answer or after", async (t) => {
    const dir = fakeCommand(t, "claude", `
      import { writeFileSync } from "node:fs";
      writeFileSync(new URL("./pid", import.meta.url), String(process.pid));
      setInterval(() => {}, 1000);
    `);
    assert.deepEqual(await askClaude({ timeoutMs: 1200 }), { code: 1, stdout: "" });
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(alive(Number(readFileSync(path.join(dir, "pid"), "utf8"))), false);
    fakeCommand(t, "claude", `console.log(${JSON.stringify(REPLY)}); setInterval(() => {}, 1000);`);
    assert.equal((await askClaude({ graceMs: 400 })).code, 0);
  });

  it("keeps Codex's input open until it answers", async (t) => {
    const result = JSON.parse(read("codex-app-server.plus.json"));
    fakeCommand(t, "codex", `
      let text = "";
      process.stdin.on("data", (chunk) => {
        text += chunk;
        if (text.includes("rateLimits/read")) setTimeout(() => console.log(${JSON.stringify(JSON.stringify(result))}), 300);
      }).on("end", () => process.exit(0));
    `);
    const { code, stdout } = await askCodex({ home: "/nowhere" });
    assert.equal(code, 0);
    assert.deepEqual(codex.parse(stdout, NOW).windows.map((w) => w.id), ["codex:primary", "codex:secondary"]);
  });

  it("falls back to the quota in Codex's newest log", async (t) => {
    fakeCommand(t, "codex", "process.exit(1);");
    const home = folder(t, "codex");
    const dir = path.join(home, ".codex", "sessions", "2026", "11");
    mkdirSync(dir, { recursive: true });
    const at = new Date().toISOString();
    const reading = (used) => JSON.stringify({ timestamp: at, payload: { type: "token_count", rate_limits: { limit_id: "codex", primary: { used_percent: used, window_minutes: 300, resets_at: NOW } } } });
    writeFileSync(path.join(dir, "a.jsonl"), [reading(10), reading(20), '{"type":"other"}', ""].join("\n"));
    const { stdout } = await askCodex({ home });
    assert.equal(codex.parse(stdout, NOW).fallback.windows[0].percent, 20);
  });

  it("says so when an agent is not installed", async (t) => {
    fakeCommand(t, "other", "");
    assert.equal((await askClaude()).code, 127);
    assert.equal((await askCodex({ home: "/nowhere" })).code, 127);
  });
});

describe("quotas", () => {
  const window = (id, percent, extra = {}) => ({ kind: id, percent, resets_at: new Date((Math.floor(Date.now() / 1000) + 3600) * 1000).toISOString(), ...extra });
  const reply = (...limits) => ({ code: 0, stdout: JSON.stringify({ type: "control_response", response: { subtype: "success", response: { subscription_type: "max", rate_limits: { limits } } } }) });
  const missing = async () => ({ code: 127, stdout: "" });

  it("reads each agent once, then only when it is in use, and records what it read", async (t) => {
    const mac = computer(t, "Mac");
    const ctx = contextOf(mac);
    let asked = 0;
    const readers = { claude: async () => { asked += 1; return reply(window("session", 40), window("weekly_all", 95)); }, codex: missing, agy: missing };
    const refresh = (options) => withLedger(ctx, (db) => refreshQuotas(ctx, db, { read: readers, ...options }));
    const { states } = await refresh();
    await refresh();
    assert.equal(asked, 1);
    await refresh({ force: true });
    assert.equal(asked, 2);
    const cards = quotaCards(states, Math.floor(Date.now() / 1000));
    assert.deepEqual(cards.map((c) => [c.id, c.plan, c.meters.map((m) => [m.id, m.used, m.level])]), [["claude", "Max", [["session", 40, "ok"], ["weekly_all", 95, "hot"]]]]);
    await withLedger(ctx, (db) => assert.equal(db.prepare("SELECT COUNT(*) AS n FROM quota_snapshots").get().n, 2));
  });

  it("keeps the last good reading while an agent fails", async (t) => {
    const mac = computer(t, "Mac");
    const ctx = contextOf(mac);
    const readers = { claude: async () => reply(window("session", 40)), codex: missing, agy: missing };
    const refresh = () => withLedger(ctx, (db) => refreshQuotas(ctx, db, { read: readers, force: true }));
    await refresh();
    readers.claude = async () => { throw new Error("offline"); };
    const [card] = quotaCards((await refresh()).states, Math.floor(Date.now() / 1000));
    assert.deepEqual([card.problem, card.meters[0].used], ["offline", 40]);
  });

  it("hides what was hidden, and reads nothing into a window that has reset", () => {
    const now = 10_000_000;
    const w = (id, percent, resetsAt) => ({ id, short: id, long: id, percent, resetsAt, durationSec: 1000 });
    const report = { status: "ok", observedAt: now - 1000, windows: [w("a", 80, now + 500), w("b", 99, now - 5)] };
    const states = { claude: { report, lastGood: report, installed: true }, deepseek: { report: { status: "ok", observedAt: now, windows: [], keySource: null } } };
    const [card, ...rest] = quotaCards(states, now);
    assert.deepEqual(rest.map((c) => c.id), ["codex", "agy"]); // still being read; DeepSeek has no key
    assert.deepEqual(card.meters.map((m) => [m.used, m.elapsed, m.pace, m.over]), [[80, 0.5, "fast", false], [null, null, null, true]]);
    assert.equal(card.stale, true);
    assert.equal(tightest([card]).meter.id, "a");
    assert.deepEqual(quotaCards(states, now, { hidden: ["claude:a", "codex", "agy"] })[0].meters.map((m) => m.id), ["b"]);
    assert.equal(quotaCards(states, now, { hidden: ["claude", "codex", "agy"] }).length, 0);
  });

  it("puts the use of today and of all time in the tray, or the figure that was chosen", async (t) => {
    const prefs = loadPrefs(contextOf({ home: folder(t, "tray") }));
    const now = Math.floor(Date.now() / 1000);
    const report = { status: "ok", observedAt: now, plan: "max", windows: [{ id: "session", long: "5-hour", percent: 16, resetsAt: now + 60, durationSec: 18000 }, { id: "weekly_all", long: "Weekly", percent: 30, resetsAt: now + 60, durationSec: 604800 }] };
    const input = { quotas: { claude: { report, lastGood: report, installed: true } }, totals: { today: { tokens: 1_500_000, cost: 2.5, requests: 7 }, all: { tokens: 3_200_000_000 } } };
    assert.equal(trayOf({ ...input, prefs, lang: "zh" }).title, "150万 / 32亿");
    assert.equal(trayOf({ ...input, prefs: { ...prefs, tray: "quota" }, lang: "en" }).title, "70%");
    assert.equal(trayOf({ ...input, prefs: { ...prefs, tray: "quota", quotaLeft: false }, lang: "en" }).title, "30%");
    assert.equal(trayOf({ ...input, prefs: { ...prefs, tray: "none" }, lang: "en" }).title, "");
    assert.equal(trayOf({ ...input, prefs: { ...prefs, tray: "tokens" }, lang: "zh" }).title, "150万");
    assert.match(trayOf({ ...input, prefs, lang: "zh" }).tooltip, /Claude: 5 小时 84% · 每周 70%\n今天: 150万 Token · \$2\.50 · 7 次请求/);
    const none = { tokens: 0, cost: 0, requests: 0 };
    assert.equal(trayOf({ quotas: {}, prefs: { ...prefs, tray: "quota" }, totals: { today: none, all: none }, lang: "en" }).title, "");
  });

  it("knows the tray's words before the first heartbeat, from what is in the ledger", async (t) => {
    const mac = computer(t, "Mac", 2_000_000);
    const db = openLedger(path.join(mac.dataDir, "ledger.db"));
    const { machineId } = ensureLocalMachine(db, {});
    createEventWriter(db).upsert({
      eventId: "claude:now", machineId, tsMs: Date.now(), harness: "claude", provider: "anthropic", model: "claude-opus-5",
      sessionId: "s", project: "/Users/demo/orbit", inputTokens: 1_000_000, outputTokens: 0, source: "native",
    });
    db.close();
    const { tray } = await mac.run("tray", { system: "en-US" });
    assert.equal(tray.title, "1M / 3M");
    assert.equal(tray.menu.quit, "Quit Usage Monitor");
  });

  it("starts from what was chosen in Herdr, once", async (t) => {
    const herdr = folder(t, "herdr");
    const ctx = contextOf({ home: herdr, dataDir: path.join(herdr, "data/usage-monitor") });
    mkdirSync(ctx.dataDir, { recursive: true });
    writeFileSync(path.join(herdr, "shared.json"), JSON.stringify({
      "usage-monitor.prefs": { language: "zh", showRemaining: false, panelHidden: ["agy"], hiddenWindows: ["claude:session"], shownWindows: ["codex:x"], statsPeriod: "all", statsMetric: "cost" },
      "usage-monitor.apiAccounts": { entries: { x: { name: "Mine" } } },
    }));
    const first = loadPrefs(ctx);
    assert.deepEqual([first.language, first.quotaLeft, first.hiddenQuotas, first.shownQuotas, first.panelPeriod, first.panelMetric], ["zh", false, ["agy", "claude:session"], ["codex:x"], "all", "cost"]);
    assert.equal(first.apiAccounts.entries.x.name, "Mine");
    writeFileSync(path.join(ctx.dataDir, "app.json"), JSON.stringify({ ...first, language: "en" }));
    assert.equal(loadPrefs(ctx).language, "en");
  });
});

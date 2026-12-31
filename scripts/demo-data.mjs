// Invented usage, for looking at the app and for its pictures: every project,
// computer and figure is made up, and the same on each run.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEventWriter, createQuotaWriter, ensureLocalMachine, openLedger, upsertMachine } from "../engine/ledger/schema.mjs";

const DAY = 86400_000;
const HOUR = 3600_000;

/** A small generator with a seed (mulberry32), so that pictures stay alike. */
function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const AGENTS = [
  { harness: "claude", provider: "anthropic", weight: 5, account: "claude:demo@example.com", models: [["claude-opus-5-5", 5, 15e-6], ["claude-sonnet-5-5", 3, 4e-6], ["claude-haiku-5-5", 1, 1e-6]], efforts: ["medium", "high", "high", "max"] },
  { harness: "codex", provider: "openai", weight: 4, account: "codex:demo@example.com", models: [["gpt-6.2-sol", 4, 8e-6], ["gpt-6.1-terra", 2, 5e-6]], efforts: ["low", "medium", "high", "xhigh"] },
  { harness: "antigravity", provider: "google", weight: 2, account: "agy:demo@example.com", models: [["gemini-4-neon", 3, 3e-6]], efforts: ["medium", "high", "xhigh"] },
  { harness: "opencode", provider: "deepseek", weight: 1.5, models: [["deepseek-v4-pro", 2, 1e-6], ["glm-5.2", 1, 1e-6]], efforts: [""] },
  { harness: "pi", provider: "deepseek", weight: 0.8, models: [["deepseek-flash", 1, 3e-7]], efforts: [""] },
];
const PROJECTS = [["aurora-canvas", 6], ["lantern-api", 4], ["tidepool-docs", 3], ["orbit-kit", 2], ["willow-sync", 2], ["ember-cli", 1], ["fieldnote", 1], ["harbor", 0.6], ["juniper", 0.4], ["mosaic", 0.3]];
const COMPUTERS = [["m_demo_desk01", "Studio", 6, "darwin"], ["m_demo_lap002", "Laptop", 3, "win32"]];

export async function demoHome({ days = 300, now = Date.now() } = {}) {
  const home = await mkdtemp(path.join(os.tmpdir(), "usage-monitor-demo-"));
  const dataDir = path.join(home, "data");
  await mkdir(dataDir, { recursive: true });
  const next = random(7);
  const choose = (list, weightOf) => {
    let at = next() * list.reduce((sum, item) => sum + weightOf(item), 0);
    return list.find((item) => (at -= weightOf(item)) < 0) ?? list[0];
  };
  const db = openLedger(path.join(dataDir, "ledger.db"));
  ensureLocalMachine(db, { machineId: COMPUTERS[0][0], displayName: COMPUTERS[0][1], platform: COMPUTERS[0][3] });
  upsertMachine(db, { machineId: COMPUTERS[1][0], displayName: COMPUTERS[1][1], platform: COMPUTERS[1][3], lastSeenMs: now });
  const events = createEventWriter(db);
  const quotas = createQuotaWriter(db);
  const used = new Map(); // a week's cost per account, for its quota
  let n = 0;
  db.exec("BEGIN");
  for (let d = days; d >= 0; d -= 1) {
    const midnight = new Date(now - d * DAY).setHours(0, 0, 0, 0);
    const weekend = [0, 6].includes(new Date(midnight).getDay());
    const rise = 0.5 + 0.9 * (1 - d / days) + 0.5 * Math.sin(d / 17);
    const sessions = next() < (weekend ? 0.55 : 0.08) ? 0 : Math.round((weekend ? 2 : 5) * rise * (0.4 + next() * 1.3));
    for (let s = 0; s < sessions; s += 1) {
      const agent = choose(AGENTS, (a) => a.weight * (a.harness === "antigravity" && d > 120 ? 0 : 1));
      const [model, , price] = choose(agent.models, (m) => m[1]);
      const [project] = choose(PROJECTS, (p) => p[1]);
      const [machineId, , , platform] = choose(COMPUTERS, (c) => c[2]);
      const effort = agent.efforts[Math.floor(next() * agent.efforts.length)];
      const turns = 4 + Math.floor(next() ** 2 * 60);
      let ts = midnight + (8 + next() * 14) * HOUR;
      let context = 12_000 + next() * 30_000;
      for (let i = 0; i < turns && ts < now; i += 1) {
        const output = Math.round(150 + next() ** 3 * 4000);
        const input = Math.round(300 + next() ** 2 * 6000);
        const costUsd = (input + context * 0.1) * price * 0.2 + output * price;
        const firstTokenMs = Math.round(500 + next() ** 2 * 4000);
        n += 1;
        events.upsert({
          eventId: `demo:${n}`, machineId, tsMs: Math.round(ts), harness: agent.harness, provider: agent.provider, model, sessionId: `s${d}-${s}`,
          project: platform === "win32" ? `C:/Users/demo/code/${project}` : `/Users/demo/code/${project}`,
          inputTokens: input, outputTokens: output, cacheReadTokens: Math.round(context), cacheWriteTokens: Math.round(input * 0.4), reasoningTokens: Math.round(output * next() * 0.5),
          costUsd, activeMs: 4000 + output * 9, latencyMs: firstTokenMs + output * 9, firstTokenMs, effort, accountId: agent.account, source: "native",
        });
        context = Math.min(180_000, context + input + output);
        ts += (15 + next() * 240) * 1000;
        if (agent.account) {
          const week = Math.floor((ts - now) / (7 * DAY) + 0.35);
          const key = `${agent.account}|${week}`;
          used.set(key, (used.get(key) ?? 0) + costUsd);
        }
      }
    }
  }
  const pools = { claude: ["default", "weekly_all"], codex: ["codex", "codex:secondary"], agy: ["gemini", "gemini-weekly"] };
  const size = Object.fromEntries(["claude", "codex", "agy"].map((id) => [id, Math.max(...[...used].filter(([k]) => k.startsWith(id)).map(([, v]) => v)) * 0.97]));
  for (const [key, cost] of used) {
    const [accountId, week] = key.split("|");
    if (Number(week) < -11) continue;
    const id = accountId.split(":")[0];
    const resetsAtMs = now + (Number(week) + 0.65) * 7 * DAY;
    quotas.record({
      accountId, harness: id === "agy" ? "antigravity" : id, poolId: pools[id][0], windowKind: "7d", windowId: pools[id][1], durationSec: 7 * 86400, resetsAtMs: Math.round(resetsAtMs),
      observedAtMs: Math.round(Math.min(now, resetsAtMs - HOUR)), usedPercent: Math.min(100, Math.round((cost / size[id]) * 100)), plan: { claude: "max", codex: "pro", agy: "" }[id], source: "live", machineId: COMPUTERS[0][0],
    });
  }
  db.exec("COMMIT");
  db.close();

  const s = Math.floor(now / 1000);
  const window = (id, long, percent, hours, span) => ({ id, short: id, long, percent, resetsAt: s + hours * 3600, durationSec: span * 3600 });
  const percentOf = (id) => Math.min(100, Math.round(([...used].find(([k]) => k.startsWith(id) && k.endsWith("|0"))?.[1] ?? 0) / size[id] * 100));
  const state = (plan, windows, extra = {}) => {
    const report = { status: "ok", message: null, plan, observedAt: s - 120, source: "demo", windows, ...extra };
    return { report, lastGood: report, installed: true, fetchedAt: s + 10 * 365 * 86400 };
  };
  const agyWindows = [window("gemini-5h", "5-hour", 22, 3.2, 5), window("gemini-weekly", "Weekly", percentOf("agy"), 109, 168)];
  await writeFile(path.join(dataDir, "app-quotas.json"), JSON.stringify({ states: {
    claude: state("max", [window("session", "5-hour", 58, 2.4, 5), window("weekly_all", "Weekly", percentOf("claude"), 109, 168), window("weekly_scoped:Fable", "Weekly · Fable", 81, 109, 168)]),
    codex: state("pro", [window("codex:secondary", "Weekly", percentOf("codex"), 109, 168)]),
    agy: state(null, agyWindows, {
      canSwitch: true, activeAccountId: "a", accounts: [
        { id: "a", label: "demo@example.com", active: true, status: "ok", observedAt: s - 120, windows: agyWindows },
        { id: "b", label: "studio@example.com", active: false, status: "ok", observedAt: s - 120, windows: [window("gemini-5h", "5-hour", 0, 5, 5), window("gemini-weekly", "Weekly", 93, 30, 168)] },
      ],
    }),
    deepseek: { ...state(null, [], { keySource: "saved", balance: "42.60 CNY", valueLabel: "accountBalance" }) },
  } }));
  await mkdir(path.join(dataDir, "provider-keys"), { recursive: true });
  await writeFile(path.join(dataDir, "provider-keys", "deepseek.key"), "demo");
  await writeFile(path.join(dataDir, "sync-config.json"), JSON.stringify({ enabled: false, url: "", machine: COMPUTERS[0][1], machineId: COMPUTERS[0][0] }));
  return home;
}

// What the pages show: the ledger's rows, the plan analysis and the settings.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { loadAccountResolver } from "../ledger/account-resolver.mjs";
import { derivePlanUsageFromLedger } from "../ledger/plan-query.mjs";
import { rowsFromLedger } from "../ledger/query.mjs";
import { refreshLocalLedger } from "../ledger/refresh.mjs";
import { getMeta, listMachines, setMeta } from "../ledger/schema.mjs";
import { LAST_SYNC_KEY, readSyncConfig } from "../ledger/sync.mjs";
import { readTimeZoneSetting, timeZoneInfo } from "../ledger/time-zone.mjs";
import { startOfZonedDayMs, todayKey } from "../stats/analytics.js";
import { atomicWriteJson } from "../stats/core/util.mjs";
import { planAccounts } from "./plans.mjs";
import { apiKeys, loadQuotas } from "./quota.mjs";
import { loadConfig, loadPrefs } from "./settings.mjs";

const VIEW_VERSION = 3;
// A plan's current windows move on with time.
const PLANS_FOR_MS = 5 * 60_000;

const viewFile = (ctx) => path.join(ctx.dataDir, "app-view.json");
const digest = (value) => createHash("sha1").update(JSON.stringify(value)).digest("hex");
export const lastSyncMs = (db) => Number(getMeta(db, LAST_SYNC_KEY)) || 0;

/** The sync settings a page may see: the password stays in its file. */
export const publicSync = ({ enabled, url, username, password, machine }, lastMs) => ({
  enabled, url, username, machine, hasPassword: Boolean(password), lastMs,
});

// ---- Recording ----

/** What each source gave, for the settings page. */
function sourceStats({ native, bridge, rollups }, config) {
  return Object.fromEntries(config.sources.map((source) => {
    const none = { status: "empty", files: 0, errors: 0 };
    if (!source.enabled) return [source.id, { ...none, status: "disabled" }];
    if (source.adapter === "ccswitch") {
      return [source.id, bridge.available || rollups.available ? { ...none, status: "ok", files: 1 } : none];
    }
    const { files = 0, errors = 0 } = native.bySource?.[source.id] ?? {};
    return [source.id, { status: errors ? "error" : files ? "ok" : "empty", files, errors }];
  }));
}

/** Reads what the agents wrote since the last time into the ledger. */
export async function record(ctx, db, { budgetMs = 10_000 } = {}) {
  const [config, sync] = await Promise.all([loadConfig(ctx), readSyncConfig(ctx)]);
  const result = await refreshLocalLedger(db, {
    home: ctx.home, machineId: sync.machineId, displayName: sync.machine, sources: config.sources, budgetMs,
  });
  const stats = { files: result.native.filesTotal ?? 0, filesRead: result.native.filesRead ?? 0, errors: result.native.errors ?? 0 };
  setMeta(db, "last_ingest_stats", JSON.stringify({ stats, sourceStats: sourceStats(result, config), at: new Date().toISOString() }));
}

// ---- Reading ----

/** Changes with anything a page would show; far cheaper than working that out. */
function versionOf(db) {
  const one = (sql) => Object.values(db.prepare(sql).get()).join(":");
  return [
    one("SELECT COUNT(*), COALESCE(MAX(updated_ms), 0) FROM usage_events"),
    one("SELECT COUNT(*), COALESCE(MAX(updated_ms), 0) FROM usage_rollups"),
    one("SELECT COALESCE(GROUP_CONCAT(machine_id || display_name || hidden), '') FROM machines"),
    one("SELECT COUNT(*), COALESCE(MAX(observed_at_ms), 0), TOTAL(used_percent), SUM(exhausted), TOTAL(resets_at_ms) FROM quota_snapshots"),
    getMeta(db, "last_ingest_stats") && digest(JSON.parse(getMeta(db, "last_ingest_stats")).sourceStats),
  ];
}

const present = (row) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== 0 && value != null));

function devicesOf(db) {
  const newest = new Map(db.prepare("SELECT machine_id AS id, MAX(ts_ms) AS ms FROM usage_events GROUP BY machine_id").all().map((r) => [r.id, r.ms]));
  return listMachines(db).filter((m) => !m.hidden).map((m) => ({
    name: m.display_name, platform: m.platform, local: Boolean(m.is_local), lastUsedMs: newest.get(m.machine_id) ?? 0,
  }));
}

async function readView(ctx) {
  try {
    const view = JSON.parse(await readFile(viewFile(ctx), "utf8"));
    return view.version === VIEW_VERSION ? view : null;
  } catch {
    return null;
  }
}

/** The last answer as it is, to show at once while a new one is made. */
export const cachedView = async (ctx) => ({ view: await readView(ctx) });

/**
 * Everything the pages show. `known` is the stamp of the answer the page has:
 * when nothing changed since, only the times are sent.
 */
export async function view(ctx, db, { known = null } = {}) {
  const [config, sync] = await Promise.all([loadConfig(ctx), readSyncConfig(ctx)]);
  const prefs = loadPrefs(ctx);
  const quotas = loadQuotas(ctx);
  const timeZone = readTimeZoneSetting(ctx.dataDir);
  const zone = timeZoneInfo(timeZone);
  const live = { at: Date.now(), quotas, sync: publicSync(sync, lastSyncMs(db)) };
  const keys = apiKeys(ctx);
  const stamp = digest([VIEW_VERSION, versionOf(db), config, prefs, keys, zone.id, todayKey(), Math.floor(Date.now() / PLANS_FOR_MS)]);
  if (stamp === known) return { unchanged: true, stamp, ...live };
  const kept = await readView(ctx);
  if (kept?.stamp === stamp) return { ...kept, ...live };

  const { sourceStats: stats = {} } = JSON.parse(getMeta(db, "last_ingest_stats") || "{}");
  const plans = derivePlanUsageFromLedger(db, { persistLive: false, resolver: await loadAccountResolver(ctx.home) });
  const next = {
    version: VIEW_VERSION, stamp, ...live,
    rows: rowsFromLedger(db).map(present),
    plans: planAccounts(plans),
    config, prefs, zone,
    timeZone: timeZone.timeZone,
    apiKeys: keys,
    sources: config.sources.map(({ id, label, enabled, roots }) => ({ id, label, enabled, roots, ...stats[id] })),
    devices: devicesOf(db),
    dataDir: ctx.dataDir,
  };
  await atomicWriteJson(viewFile(ctx), next);
  return next;
}

/** Use straight from the ledger: today's, and of all time. */
export function totalsOf(db, { includeCache = true } = {}) {
  const cached = includeCache ? " + cache_read_tokens + cache_write_tokens" : "";
  const sum = (table, requests, where, value) => db.prepare(`
    SELECT TOTAL(input_tokens + output_tokens${cached}) AS tokens, TOTAL(cost_usd) AS cost, ${requests} AS requests
    FROM ${table} WHERE ${where} AND machine_id NOT IN (SELECT machine_id FROM machines WHERE hidden)
  `).get(value);
  const since = (ms, day) => {
    const events = sum("usage_events", "COUNT(*)", "ts_ms >= ?", ms);
    const imported = sum("usage_rollups", "TOTAL(request_count)", "date >= ?", day);
    return Object.fromEntries(["tokens", "cost", "requests"].map((key) => [key, events[key] + imported[key]]));
  };
  return { today: since(startOfZonedDayMs(Date.now()), todayKey()), all: since(1, "") };
}

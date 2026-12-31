// The settings: those of the statistics, which every synced computer and
// Herdr share, and the app's own, which stay on this computer.
import { access, readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import { atomicWriteJson, expandHome, withStoreLock } from "../stats/core/util.mjs";
import { DETECTABLE_SOURCES, defaultConfig, migrateLoadedConfig, normalizeConfig } from "../stats/core/config.mjs";
import { loadStore, saveStore } from "../stats/core/store.mjs";
import { recordSharedStatsSettings } from "../ledger/shared-settings.mjs";

// ---- Statistics ----

const exists = (file) => access(file).then(() => true, () => false);

/** Adds the agents found on this computer that the saved settings don't know yet. */
export async function mergeDetectedSources(config, home) {
  const known = new Set(config.sources.flatMap((s) => [s.id, s.adapter]));
  const added = [];
  for (const source of DETECTABLE_SOURCES) {
    if (known.has(source.id) || known.has(source.adapter)) continue;
    const found = await Promise.all(source.roots.map((root) => exists(expandHome(root, home))));
    if (found.some(Boolean)) added.push({ ...source, roots: [...source.roots] });
  }
  return added.length ? { ...config, sources: [...config.sources, ...added] } : config;
}

const parseConfig = (raw) => migrateLoadedConfig(normalizeConfig(raw)).config;

export async function loadConfig(ctx) {
  let config = defaultConfig();
  try {
    config = parseConfig(JSON.parse(await readFile(ctx.store, "utf8")).config);
  } catch {
    // Nothing saved yet.
  }
  return mergeDetectedSources(config, ctx.home);
}

export async function saveConfig(ctx, raw) {
  const config = parseConfig(raw);
  await withStoreLock(ctx.store, async () => {
    const { store } = await loadStore(ctx.store);
    const before = store.config && typeof store.config === "object" ? store.config : null;
    store.config = config;
    store.generation = (Number.isInteger(store.generation) ? store.generation : 0) + 1;
    await saveStore(ctx.store, store, { status: "complete", completed: true, now: new Date().toISOString() });
    recordSharedStatsSettings(ctx.dataDir, before, config, Date.now(), { storePath: ctx.store });
  }, { timeoutMs: 8000, meta: { role: "configure" } });
  return config;
}

// ---- The app ----

const LANGUAGES = ["auto", "en", "zh"];
const THEMES = ["auto", "light", "dark"];
export const TRAY_FIGURES = ["quota", "tokens", "cost", "none"];

const list = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === "string") : []);

function normalizePrefs(raw) {
  return {
    language: LANGUAGES.includes(raw?.language) ? raw.language : "auto",
    theme: THEMES.includes(raw?.theme) ? raw.theme : "auto",
    tray: TRAY_FIGURES.includes(raw?.tray) ? raw.tray : "quota",
    // Quotas as the part left or the part used.
    quotaLeft: raw?.quotaLeft !== false,
    hiddenQuotas: list(raw?.hiddenQuotas),
    shownQuotas: list(raw?.shownQuotas),
    apiAccounts: raw?.apiAccounts && typeof raw.apiAccounts === "object" ? { entries: raw.apiAccounts.entries ?? {} } : null,
  };
}

const prefsFile = (ctx) => path.join(ctx.dataDir, "app.json");

/** Names given to API accounts in Herdr, whose keys are in the same folder. */
function herdrApiAccounts(ctx) {
  try {
    const { entries } = JSON.parse(readFileSync(path.resolve(ctx.dataDir, "../../shared.json"), "utf8"))["usage-monitor.apiAccounts"];
    return { entries };
  } catch {
    return null;
  }
}

export function loadPrefs(ctx) {
  let raw = null;
  try {
    raw = JSON.parse(readFileSync(prefsFile(ctx), "utf8"));
  } catch {
    // The app's first run.
  }
  const prefs = normalizePrefs(raw);
  prefs.apiAccounts ??= herdrApiAccounts(ctx);
  return prefs;
}

export async function savePrefs(ctx, patch) {
  const prefs = normalizePrefs({ ...loadPrefs(ctx), ...patch });
  await atomicWriteJson(prefsFile(ctx), prefs);
  return prefs;
}

#!/usr/bin/env node
// One job of the app, in a process of its own that ends with it: nothing of
// Node stays in memory between jobs.
//
//   worker.mjs <job>   its options as JSON on stdin, its answer as JSON on stdout
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { contextOf, widenPath, withLedger } from "./app/context.mjs";
import { cachedView, record, totalsOf, view } from "./app/data.mjs";
import { exportReport } from "./app/export.mjs";
import { apiKeys, forgetQuota, loadQuotas, refreshQuotas } from "./app/quota.mjs";
import { loadConfig, loadPrefs, saveConfig, savePrefs } from "./app/settings.mjs";
import { checkSync, saveSync, share, sync } from "./app/sync.mjs";
import { trayOf } from "./app/tray.mjs";
import { keyFile, prepareProviderKeys } from "./helpers/account-balances.mjs";
import { addAccountViaLogin, importCurrentAccount, listAccounts, removeAccount, switchAccount } from "./helpers/agy-accounts.mjs";
import { loadCurrentAccountResolver } from "./ledger/account-resolver.mjs";
import { createQuotaWriter, ensureLocalMachine } from "./ledger/schema.mjs";
import { syncManualQuotaMarks } from "./ledger/sync.mjs";
import { applyTimeZone, isTimeZoneSetting, writeTimeZoneSetting } from "./ledger/time-zone.mjs";
import { PROVIDERS } from "./limits/providers/index.js";
import { removeApiAccount, saveApiAccount } from "./limits/lib/api-accounts.js";
import { isApiQuota } from "./limits/lib/quota-groups.js";

const SYNC_EVERY_MS = 5 * 60_000;

const languageOf = (prefs, system) => (prefs.language !== "auto" ? prefs.language : /^zh/i.test(system ?? "") ? "zh" : "en");

/** What the tray shows of what is known already: at once, for when the app starts. */
async function tray(ctx, { system = "" } = {}) {
  const [config, prefs] = [await loadConfig(ctx), loadPrefs(ctx)];
  const totals = await withLedger(ctx, (db) => totalsOf(db, config));
  return { tray: trayOf({ quotas: loadQuotas(ctx), prefs, totals, lang: languageOf(prefs, system) }) };
}

/**
 * The app's heartbeat: records new use, reads the quotas that can have moved,
 * syncs when it is time, and says what the tray shows. `force` does it all now.
 */
async function tick(ctx, { force = false, open = false, system = "" } = {}) {
  await withLedger(ctx, async (db) => {
    await record(ctx, db);
    await refreshQuotas(ctx, db, { force, open });
  });
  let syncError = null;
  try {
    await sync(ctx, { minAgeMs: force ? 0 : SYNC_EVERY_MS - 15_000 });
  } catch (error) {
    syncError = reasonOf(error);
  }
  return { syncError, ...await tray(ctx, { system }) };
}

const CONFIG_FIELDS = ["weekStartsOn", "includeCache", "palette", "refreshSeconds"];

/** Saves changed settings: the app's own, those of the statistics, the sources and the time zone. */
async function saveSettings(ctx, { prefs, config, sources, timeZone } = {}) {
  if (prefs) {
    const { apiAccounts: _own, ...patch } = prefs;
    await savePrefs(ctx, patch);
  }
  if (timeZone !== undefined) {
    if (!isTimeZoneSetting(timeZone)) throw new Error("Unknown time zone");
    writeTimeZoneSetting(ctx.dataDir, { timeZone });
  }
  if (config || sources) {
    const saved = await loadConfig(ctx);
    const fields = Object.fromEntries(Object.entries(config ?? {}).filter(([key]) => CONFIG_FIELDS.includes(key)));
    await saveConfig(ctx, {
      ...saved, ...fields,
      sources: saved.sources.map((source) => {
        const { enabled = source.enabled, roots = source.roots } = sources?.[source.id] ?? {};
        return { ...source, enabled, roots };
      }),
    });
  }
  if (config || timeZone !== undefined) await share(ctx);
  return {};
}

/** Marks a week whose quota nobody read as used up, or takes the mark back; the other computers get it too. */
async function markExhausted(ctx, { accountId, harness, poolId, resetsAtMs, exhausted } = {}) {
  await withLedger(ctx, async (db) => {
    const { machineId } = ensureLocalMachine(db);
    createQuotaWriter(db).setManualExhausted({ accountId, harness, poolId, windowKind: "7d", resetsAtMs, exhausted: exhausted === true, machineId });
    await share(ctx, async (transport) => syncManualQuotaMarks(db, transport, { resolver: await loadCurrentAccountResolver(ctx.home) }));
  });
  return {};
}

/** Saves an API account's name and key, or removes it. A key is only ever written to its own file. */
async function saveKey(ctx, { id = null, vendor, name = "", key = "", remove = false } = {}) {
  if (!PROVIDERS.some((p) => isApiQuota(p) && p.id === vendor)) throw new Error("Unknown provider");
  const known = apiKeys(ctx).filter((account) => account.vendor === vendor);
  if (id != null && !known.some((account) => account.id === id)) throw new Error("Unknown account");
  // The first account goes by its vendor's name, as it does in Herdr.
  const target = id ?? (known.every((account) => !account.source) ? vendor : `api-${vendor}-${randomBytes(4).toString("hex")}`);
  const { apiAccounts } = loadPrefs(ctx);
  const file = keyFile(ctx.dataDir, target);
  if (remove) {
    await rm(file, { force: true });
    await savePrefs(ctx, { apiAccounts: removeApiAccount(apiAccounts, target) });
  } else {
    const text = String(key).trim();
    if (!text && id == null) throw new Error("errNoKey");
    if (text) {
      await prepareProviderKeys(ctx.dataDir);
      const next = `${file}.${process.pid}.tmp`;
      await writeFile(next, text, { mode: 0o600 });
      await rename(next, file);
    }
    await savePrefs(ctx, { apiAccounts: saveApiAccount(apiAccounts, target, vendor, String(name).trim()) });
  }
  await forgetQuota(ctx, target);
  return {};
}

const AGY = { list: listAccounts, import: importCurrentAccount, add: addAccountViaLogin, switch: switchAccount, remove: removeAccount };

/** The saved Antigravity accounts, after an `action` on them. Their sign-ins stay out of the answer. */
async function agy(ctx, { action = "list", accountId } = {}) {
  if (!Object.hasOwn(AGY, action)) throw new Error("Unknown action");
  const args = accountId === undefined ? [] : [accountId];
  const result = await AGY[action](ctx.dataDir, ctx.home, ...args, ctx.agyDeps);
  if (!result.ok) throw new Error(result.error);
  if (action !== "list") await forgetQuota(ctx, "agy");
  const { canSwitch, uncollectedLogin, accounts } = action === "list" ? result : await listAccounts(ctx.dataDir, ctx.home, ctx.agyDeps);
  return { canSwitch, uncollected: uncollectedLogin, accounts: accounts.map(({ id, label, active }) => ({ id, label, active })) };
}

const JOBS = {
  tray,
  tick,
  view: (ctx, options) => withLedger(ctx, (db) => view(ctx, db, options)),
  "cached-view": cachedView,
  sync,
  "check-sync": checkSync,
  "save-sync": saveSync,
  "save-settings": saveSettings,
  "save-key": saveKey,
  "mark-exhausted": markExhausted,
  agy,
  export: (ctx, options) => withLedger(ctx, async (db) => exportReport(ctx, await view(ctx, db), options)),
};

// What the pages have words for goes to them as the word's key (ui/words.js).
const NETWORK = /^(E(NOTFOUND|CONN\w+|AI_AGAIN|TIMEDOUT|HOSTUNREACH|NETUNREACH)|UND_ERR_\w*TIMEOUT)$/;
function reasonOf(error) {
  const message = String(error?.message ?? error);
  if (/^WebDAV auth failed/.test(message)) return "errAuth";
  if (NETWORK.test(error?.cause?.code ?? error?.code ?? "")) return "errNetwork";
  return error?.cause?.message ? `${message}: ${error.cause.message}` : message;
}

export async function runJob(name, options = {}, where = {}) {
  if (!Object.hasOwn(JOBS, name)) throw new Error(`Unknown job: ${name}`);
  const ctx = { ...contextOf(where), agyDeps: where.agyDeps };
  applyTimeZone(ctx.dataDir);
  return JOBS[name](ctx, options);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let answer;
  try {
    const input = readFileSync(0, "utf8").trim();
    process.env.PATH = widenPath(contextOf().home);
    // For invented data: leaves the sign-ins of this computer alone.
    const agyDeps = process.env.USAGE_MONITOR_KEYCHAIN === "off" ? { keychain: { supported: false, read: async () => null } } : undefined;
    answer = { ok: true, ...await runJob(process.argv[2], input ? JSON.parse(input) : {}, { agyDeps }) };
  } catch (error) {
    answer = { ok: false, error: reasonOf(error) };
  }
  process.stdout.write(`${JSON.stringify(answer)}\n`);
}

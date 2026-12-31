// WebDAV sync: running it, and its settings.
import { ensureLocalMachine } from "../ledger/schema.mjs";
import { syncSharedSettings } from "../ledger/shared-settings.mjs";
import { readSyncConfig, runConfiguredWebdavSync, writeSyncConfig } from "../ledger/sync.mjs";
import { createWebdavTransport } from "../ledger/transport.mjs";
import { withLedger } from "./context.mjs";
import { lastSyncMs, publicSync, record } from "./data.mjs";

/** Syncs now, unless Herdr or this app did less than `minAgeMs` ago. */
export async function sync(ctx, { force = false, minAgeMs = 0 } = {}) {
  const cfg = await readSyncConfig(ctx);
  if (!force && !cfg.enabled) return { skipped: "disabled" };
  if (!cfg.url) return { skipped: "not-set-up" };
  if (!force && await withLedger(ctx, lastSyncMs) > Date.now() - minAgeMs) return { skipped: "recent" };
  if (force) await withLedger(ctx, (db) => record(ctx, db)); // so that what is sent is up to date
  const result = await runConfiguredWebdavSync({ ...ctx, ledgerPath: ctx.ledger, force });
  if (result.ok === false) throw new Error(result.error);
  return { sent: result.pushedShards ?? 0, received: result.insertedCalls ?? 0, devices: result.machines?.length ?? 0 };
}

/** The address without a trailing slash; the errors are keys of the pages' words. */
function addressOf(raw) {
  const text = String(raw ?? "").trim();
  if (!URL.canParse(text)) throw new Error("errAddress");
  const url = new URL(text);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("errScheme");
  if (url.username || url.password) throw new Error("errAccount");
  return url.href.replace(/\/+$/, "");
}

/** The saved settings with a form's changes; a password left out keeps the saved one. */
async function merged(ctx, form) {
  const saved = await readSyncConfig(ctx);
  const next = { ...saved };
  if (form.url !== undefined) next.url = form.url.trim() === "" ? "" : addressOf(form.url);
  if (form.username !== undefined) next.username = String(form.username).trim();
  if (form.password) next.password = String(form.password);
  if (form.machine !== undefined) next.machine = String(form.machine).trim() || saved.machine;
  if (form.enabled !== undefined) next.enabled = form.enabled === true;
  // A saved password is for the server it was saved with.
  const moved = saved.url && next.url && new URL(saved.url).origin !== new URL(next.url).origin;
  if (moved && !form.password) next.password = "";
  if (!next.url) next.enabled = false;
  return next;
}

const transportOf = (cfg) => createWebdavTransport({ ...cfg, retries: 0 });

export async function checkSync(ctx, { form = {} } = {}) {
  const cfg = await merged(ctx, form);
  if (!cfg.url) throw new Error("errAddress");
  await transportOf(cfg).listDir("");
  return {};
}

export async function saveSync(ctx, { form = {} } = {}) {
  const next = await merged(ctx, form);
  return withLedger(ctx, async (db) => {
    const local = ensureLocalMachine(db, { machineId: next.machineId, displayName: next.machine });
    await writeSyncConfig({ ...next, machineId: local.machineId, machine: local.displayName }, ctx);
    return { sync: publicSync({ ...next, machine: local.displayName }, lastSyncMs(db)) };
  });
}

/** Sends a changed setting to the other computers now; the next sync does it otherwise. */
export async function share(ctx, send = (transport) => syncSharedSettings(transport, ctx.dataDir)) {
  try {
    const cfg = await readSyncConfig(ctx);
    if (cfg.enabled && cfg.url) await send(transportOf(cfg));
  } catch {
    // It is saved here either way.
  }
}


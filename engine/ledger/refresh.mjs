// One pass over everything local that can hold new usage.
import { access, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { bridgeCcSwitchLogs, ccSwitchDbPath, migrateCcSwitchRollupsOnce } from "./ccswitch-bridge.mjs";
import { DEFAULT_NATIVE_SOURCES, ingestNativeLogs } from "./native-ingest.mjs";
import { ensureLocalMachine } from "./schema.mjs";

function expandHomePath(raw, home) {
  const value = String(raw ?? "").trim();
  if (!value) return null;
  if (value === "~") return home;
  if (value.startsWith("~/") || value.startsWith("~\\")) return path.join(home, value.slice(2));
  return value;
}

async function resolveCcSwitchSource(sources, home) {
  const entry = Array.isArray(sources)
    ? sources.find((s) => s && (s.adapter === "ccswitch" || s.id === "ccswitch"))
    : null;
  if (!entry) return { enabled: true, dbFile: ccSwitchDbPath(home) };
  if (entry.enabled === false) return { enabled: false, dbFile: null };
  const roots = Array.isArray(entry.roots) ? entry.roots : [];
  if (roots.length === 0) return { enabled: true, dbFile: ccSwitchDbPath(home) };
  let fallback = null;
  for (const raw of roots) {
    const expanded = expandHomePath(raw, home);
    if (!expanded) continue;
    let candidate = expanded;
    try {
      const info = await stat(expanded);
      if (info.isDirectory()) candidate = path.join(expanded, "cc-switch.db");
    } catch {
      // Path may not exist yet; keep as configured.
    }
    if (!fallback) fallback = candidate;
    try {
      await access(candidate);
      return { enabled: true, dbFile: candidate };
    } catch {
      // Try next configured root.
    }
  }
  return { enabled: true, dbFile: fallback ?? ccSwitchDbPath(home) };
}

/**
 * Runs a full local ingestion pass into ledger.db:
 * 1. One-time sealed historical rollup migration + pricing sync from CC Switch (read-only).
 * 2. Incremental native log ingestion (Claude, Codex, Antigravity, Pi, DSH, Copilot, OpenCode).
 * 3. Incremental read-only CC Switch proxy/pruned-transcript backfill & cost enrichment.
 */
export async function refreshLocalLedger(db, {
  home = os.homedir(),
  displayName = null,
  machineId = null,
  sources = DEFAULT_NATIVE_SOURCES,
  budgetMs = 15_000,
  forceBridge = false,
} = {}) {
  const local = ensureLocalMachine(db, { machineId, displayName });
  const ccCfg = await resolveCcSwitchSource(sources, home);
  const rollups = ccCfg.enabled
    ? await migrateCcSwitchRollupsOnce(db, { home, machineId: local.machineId, dbFile: ccCfg.dbFile })
    : { available: false, migrated: false, disabled: true, rollupsImported: 0, pricingSynced: 0 };
  const native = await ingestNativeLogs(db, { home, machineId: local.machineId, sources, budgetMs });
  const bridge = ccCfg.enabled
    ? await bridgeCcSwitchLogs(db, { home, machineId: local.machineId, dbFile: ccCfg.dbFile, force: forceBridge })
    : { available: false, skipped: true, disabled: true, inserted: 0, merged: 0, pricingSynced: 0 };
  return { local, rollups, native, bridge };
}

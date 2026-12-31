// Where things are, and how a job reaches the ledger.
import { readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultDataDir, openLedger } from "../ledger/schema.mjs";

/**
 * The data folder is the one Herdr's Usage Monitor uses, also on a computer
 * without Herdr: two ledgers on one computer would sync as two computers and
 * count its usage twice.
 */
export function contextOf({ dataDir = process.env.USAGE_MONITOR_DATA, home = os.homedir() } = {}) {
  const dir = path.resolve(dataDir || defaultDataDir(home));
  return { home, dataDir: dir, store: path.join(dir, "stats.json"), ledger: path.join(dir, "ledger.db") };
}

/** Opens the ledger for `use` and closes it after, also when `use` is asynchronous. */
export async function withLedger(ctx, use) {
  const db = openLedger(ctx.ledger);
  try {
    return await use(db);
  } finally {
    db.close();
  }
}

/** Folders the agents' own commands are in: an app that a person opens gets a short PATH. */
export function widenPath(home, env = process.env, platform = process.platform) {
  const inHome = (...parts) => path.join(home, ...parts);
  let extra;
  if (platform === "win32") {
    extra = [inHome(".local", "bin"), path.join(env.APPDATA ?? inHome("AppData", "Roaming"), "npm"), inHome(".bun", "bin")];
  } else {
    const nvm = inHome(".nvm", "versions", "node");
    let versions = [];
    try {
      versions = readdirSync(nvm).sort((a, b) => b.localeCompare(a, "en", { numeric: true })).slice(0, 1);
    } catch {
      // No nvm.
    }
    extra = [inHome(".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", inHome(".bun", "bin"), ...versions.map((v) => path.join(nvm, v, "bin"))];
  }
  const now = (env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean);
  return [...new Set([...now, ...extra])].join(path.delimiter);
}

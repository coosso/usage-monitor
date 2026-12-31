import { stat } from "node:fs/promises";
import { atomicWriteJson, isPlainObject } from "./util.mjs";

// The dashboard and status paths must stay fast while a long indexer holds the
// writer lock. This sidecar is a compact, metadata-only copy of the committed
// aggregate rows plus the truthful scan state. It is always derived from the
// committed store and is never read as a source for mutation.
const CACHE_VERSION = 2;
const FINGERPRINT_FIELDS = ["dev", "ino", "size", "mtimeNs"];

export function presentationCachePath(storePath) {
  return `${storePath}.cache.json`;
}

/**
 * Exact identity of one committed atomic store revision. The publisher calls
 * this only after its store rename while still holding the writer lock, so a
 * cache can never inherit a newer revision's fingerprint by racing a commit.
 */
export async function storeRevisionFingerprint(storePath) {
  const info = await stat(storePath, { bigint: true });
  if (!info.isFile()) return null;
  return {
    dev: String(info.dev),
    ino: String(info.ino),
    size: String(info.size),
    mtimeNs: String(info.mtimeNs),
  };
}

function validFingerprint(value) {
  return isPlainObject(value)
    && FINGERPRINT_FIELDS.every((field) => typeof value[field] === "string" && value[field]);
}

export async function writePresentationCache(
  storePath,
  { savedAt, store, rows, fingerprint },
) {
  if (!validFingerprint(fingerprint)) {
    throw new Error("presentation cache requires the committed store fingerprint");
  }
  const scan = isPlainObject(store?.scan) ? store.scan : {};
  const value = {
    version: CACHE_VERSION,
    savedAt: savedAt ?? store?.lastScanAt ?? null,
    lastScanAt: store?.lastScanAt ?? null,
    lastCompletedScanAt: store?.lastCompletedScanAt ?? null,
    generation: Number.isInteger(store?.generation) ? store.generation : 0,
    config: store?.config ?? {},
    rows: Array.isArray(rows) ? rows : [],
    scan,
    storeFingerprint: fingerprint,
  };
  await atomicWriteJson(presentationCachePath(storePath), value);
  return value;
}

import { readFile } from "node:fs/promises";
import { storeRevisionFingerprint, writePresentationCache } from "./cache.mjs";
import { defaultConfig, migrateLoadedConfig, normalizeConfig } from "./config.mjs";
import { settleCodexInterval } from "./codex-spend.mjs";
import { codexCheckpointEvidence, codexCycleRoots, codexReferencedInput, readCodexInterval } from "./codex-draft-compat.mjs";
import {
  STORE_VERSION,
  atomicWriteJson,
  backupCorruptStore,
  ensureParent,
  hashKey,
  isPlainObject,
  toNonNegInt,
  tokenTotal,
} from "./util.mjs";

const SCAN_STATUSES = new Set([
  "idle",
  "running",
  "partial",
  "complete",
  "failed",
  "reconfiguring",
]);

function zeroScanStats() {
  return { files: 0, filesRead: 0, bytesRead: 0, unchangedFiles: 0, errors: 0 };
}

export function emptyScanState() {
  return {
    status: "idle",
    generation: 0,
    startedAt: null,
    updatedAt: null,
    completedAt: null,
    processed: 0,
    total: 0,
    stats: zeroScanStats(),
    sourceStats: {},
    warnings: [],
    currentFile: null,
    pendingFile: null,
    workerPid: null,
    error: null,
  };
}

/** Additive, backward-compatible store metadata for truthful scan state. */
export function ensureStoreMeta(store) {
  if (!Number.isInteger(store.generation) || store.generation < 0) store.generation = 0;
  if (store.lastCompletedScanAt === undefined) store.lastCompletedScanAt = null;
  if (!isPlainObject(store.scan)) store.scan = emptyScanState();
  const scan = store.scan;
  if (!SCAN_STATUSES.has(scan.status)) scan.status = "idle";
  if (!Number.isInteger(scan.generation) || scan.generation < 0) scan.generation = 0;
  for (const field of ["startedAt", "updatedAt", "completedAt", "currentFile", "error"]) {
    if (scan[field] === undefined) scan[field] = null;
  }
  if (!isPlainObject(scan.stats)) scan.stats = zeroScanStats();
  if (!isPlainObject(scan.sourceStats)) scan.sourceStats = {};
  if (!Array.isArray(scan.warnings)) scan.warnings = [];
  if (!Number.isInteger(scan.processed) || scan.processed < 0) scan.processed = 0;
  if (!Number.isInteger(scan.total) || scan.total < 0) scan.total = 0;
  if (scan.pendingFile !== null && !isPlainObject(scan.pendingFile)) scan.pendingFile = null;
  if (!Number.isInteger(scan.workerPid) || scan.workerPid <= 0) scan.workerPid = null;
  return store;
}

export function storeGeneration(store) {
  const value = Number(store?.generation);
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

export function emptyStore(config = defaultConfig()) {
  const store = {
    version: STORE_VERSION,
    config,
    generation: 0,
    nextFileId: 1,
    files: {},
    dedup: {},
    tasks: {},
    lastScanAt: null,
    lastCompletedScanAt: null,
    scan: emptyScanState(),
  };
  prepareStore(store);
  return store;
}

export function prepareStore(store) {
  const byId = new Map();
  for (const entry of Object.values(store.files ?? {})) {
    if (entry && Number.isInteger(entry.id)) {
      byId.set(entry.id, entry);
      attachStore(entry, store);
    }
  }
  Object.defineProperty(store, "_byId", {
    value: byId,
    enumerable: false,
    writable: true,
    configurable: true,
  });
  Object.defineProperty(store, "_codexEchoes", {
    value: new Set(codexEchoKeys(store)),
    configurable: true,
  });
  return store;
}

function attachStore(entry, store) {
  if (entry._store === store) return;
  Object.defineProperty(entry, "_store", {
    value: store, enumerable: false, writable: true, configurable: true,
  });
}

export function findFileById(store, id) {
  if (!store._byId) prepareStore(store);
  return store._byId.get(id) ?? null;
}

export function deleteFileEntry(store, key) {
  const entry = store.files[key];
  if (!entry) return null;
  store._tx?.deleteFileEntry(key, entry);
  removeOwnedMetadata(store, entry.id);
  delete store.files[key];
  if (store._byId) store._byId.delete(entry.id);
  return entry;
}

export function removeOwnedMetadata(store, fileId) {
  const tx = store._tx;
  for (const [key, value] of Object.entries(store.dedup)) {
    if (!Array.isArray(value)) continue;
    const aux = value[DEDUP_AUX_INDEX];
    const hasCopy = isPlainObject(aux) && Array.isArray(aux.copies) && aux.copies.includes(fileId);
    if (hasCopy) tx?.touchDedup(key);
    if (hasCopy) {
      dropCopyCandidate(value, DEDUP_AUX_INDEX, fileId);
      if (aux.codexObserved) delete aux.codexObserved[fileId];
    }
    if (value[0] !== fileId) continue;
    tx?.touchDedup(key);
    if (transferDedupOwnership(store, value)) continue;
    store._codexEchoes.delete(key);
    delete store.dedup[key];
  }
  for (const [key, value] of Object.entries(store.tasks)) {
    if (!Array.isArray(value)) continue;
    const aux = value[TASK_AUX_INDEX];
    const hasCopy = isPlainObject(aux) && Array.isArray(aux.copies) && aux.copies.includes(fileId);
    if (hasCopy) {
      tx?.touchTask(key);
      dropCopyCandidate(value, TASK_AUX_INDEX, fileId);
      if (aux.copyTargets) delete aux.copyTargets[fileId];
    }
    if (value[0] !== fileId) continue;
    tx?.touchTask(key);
    if (transferTaskOwnership(store, value)) continue;
    delete store.tasks[key];
  }
}

export function getOrCreateRow(file, meta) {
  storeTrackFileForRow(file);
  // OpenCode puts the entire history in one file. A linear search here makes
  // a cold scan quadratic in the number of session/model buckets.
  if (!file._rowIndex || file._rowIndex.length !== file.rows.length) {
    const map = new Map();
    file.rows.forEach((row, index) => {
      const key = rowKey(row);
      if (!map.has(key)) map.set(key, index);
    });
    Object.defineProperty(file, "_rowIndex", {
      value: { map, length: file.rows.length }, configurable: true,
    });
  }
  const key = rowKey(meta);
  const existing = file._rowIndex.map.get(key);
  if (existing !== undefined) return existing;
  file.rows.push({
    day: meta.day,
    session: meta.session,
    harness: meta.harness,
    provider: meta.provider,
    model: meta.model,
    project: meta.project,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    messages: 0,
  });
  const index = file.rows.length - 1;
  file._rowIndex.map.set(key, index);
  file._rowIndex.length = file.rows.length;
  return index;
}

function storeTrackFileForRow(file) {
  const store = file?._store;
  if (!store?._tx) return;
  store._tx.trackFile(file);
}

function addRowTokens(row, tokens) {
  row.input = toNonNegInt(row.input + tokens.input);
  row.output = toNonNegInt(row.output + tokens.output);
  row.cacheRead = toNonNegInt(row.cacheRead + tokens.cacheRead);
  row.cacheWrite = toNonNegInt(row.cacheWrite + tokens.cacheWrite);
  row.reasoning = toNonNegInt(row.reasoning + tokens.reasoning);
}

const TOKEN_FIELDS = ["input", "output", "cacheRead", "cacheWrite", "reasoning"];
const DEDUP_AUX_INDEX = 7;
const TASK_AUX_INDEX = 5;
const OPENCODE_V2_USAGE_PREFIX = "opencode-v2:";

function validAuxMeta(meta) {
  return (
    isPlainObject(meta) &&
    ["day", "session", "harness", "provider", "model", "project"].every(
      (field) => typeof meta[field] === "string",
    )
  );
}

function dropCopyCandidate(entry, index, fileId) {
  const aux = entry[index];
  if (!isPlainObject(aux) || !Array.isArray(aux.copies)) return;
  aux.copies = aux.copies.filter((id) => id !== fileId);
}

function takeCandidate(store, aux) {
  while (aux.copies.length > 0) {
    const candidateId = aux.copies.shift();
    const candidate = findFileById(store, candidateId);
    if (candidate) return candidate;
  }
  return null;
}

// Only live copy membership plus the writer's parser stamp can turn an
// auxiliary observation into a migration witness. Downgrades may leave
// unknown observation fields behind after retiring or rewriting a copy.
function liveCodexObservation(store, aux, id) {
  const observation = aux.codexObserved?.[id];
  const parser = findFileById(store, id)?.state.codexParserVersion;
  return observation && parser >= 17 && parser === (observation.parserVersion ?? 17) ? observation : null;
}

function transferDedupOwnership(store, entry) {
  const aux = entry[DEDUP_AUX_INDEX];
  if (!isPlainObject(aux) || !Array.isArray(aux.copies) || !validAuxMeta(aux.meta)) {
    return false;
  }
  if (aux.codexObserved) {
    // Old maxima may contain a real revision from any unreparsed copy.
    const unread = aux.copies.find((id) => findFileById(store, id) && !liveCodexObservation(store, aux, id));
    if (unread !== undefined) {
      aux.copies = [unread, ...aux.copies.filter((id) => id !== unread)];
    } else {
      let verified = [0, 0, 0, 0, 0];
      for (const id of aux.copies) {
        const observation = liveCodexObservation(store, aux, id);
        if (observation) verified = codexRevisionVector(verified, observation.tokens);
      }
      entry.splice(2, TOKEN_FIELDS.length, ...verified);
      aux.meta = liveCodexObservation(store, aux, aux.copies.find((id) => findFileById(store, id)))?.meta ?? aux.meta;
      delete aux.codexObserved;
    }
  }
  const candidate = takeCandidate(store, aux);
  if (!candidate) return false;
  store._tx?.trackFile(candidate);
  const rowIdx = getOrCreateRow(candidate, aux.meta);
  store._tx?.trackRow(candidate, rowIdx);
  const row = candidate.rows[rowIdx];
  addRowTokens(row, {
    input: entry[2],
    output: entry[3],
    cacheRead: entry[4],
    cacheWrite: entry[5],
    reasoning: entry[6],
  });
  if (aux.countMessage !== false) row.messages = toNonNegInt(row.messages + 1);
  entry[0] = candidate.id;
  entry[1] = rowIdx;
  return true;
}

function transferTaskOwnership(store, entry) {
  const aux = entry[TASK_AUX_INDEX];
  if (!isPlainObject(aux) || !Array.isArray(aux.copies) || !validAuxMeta(aux.meta)) {
    return false;
  }
  const candidate = takeCandidate(store, aux);
  if (!candidate) return false;
  store._tx?.trackFile(candidate);
  if (aux.usageKey) {
    const previous = aux.usageKey;
    aux.usageKey = aux.copyTargets?.[candidate.id] ?? previous;
    if (aux.copyTargets) {
      delete aux.copyTargets[candidate.id];
      for (const id of aux.copies) aux.copyTargets[id] ??= previous;
    }
    entry[1] = -1;
  } else {
    entry[1] = getOrCreateRow(candidate, aux.meta);
  }
  entry[0] = candidate.id;
  return true;
}

function codexEchoKeys(store) {
  return Object.keys(store.dedup ?? {}).filter((key) => store.dedup[key]?.[DEDUP_AUX_INDEX]?.echo);
}

function indexedUsageRow(store, entry) {
  return Array.isArray(entry) ? findFileById(store, entry[0])?.rows?.[entry[1]] : null;
}

function codexTaskRow(store, key) {
  const usage = store.dedup[key];
  const echo = usage?.[DEDUP_AUX_INDEX]?.echo;
  const response = echo && !echo.total && !echo.covered && indexedUsageRow(store, store.dedup[echo.key]);
  return response || indexedUsageRow(store, usage);
}

// Cache classifications partition raw input; they are not additional spend.
const codexRawInput = ([input, , read, write]) => input + read + write;

function codexRevisionVector(previous, current) {
  const raw = Math.max(codexRawInput(previous), codexRawInput(current));
  const read = Math.min(raw, Math.max(previous[2], current[2]));
  const write = Math.min(raw - read, Math.max(previous[3], current[3]));
  return [raw - read - write, Math.max(previous[1], current[1]), read, write, Math.max(previous[4], current[4])];
}

function codexRevisionOverlap(source, target) {
  const overlap = source.map((amount, i) => Math.min(amount, target[i]));
  let reclassified = Math.min(codexRawInput(source), codexRawInput(target)) - codexRawInput(overlap);
  for (const i of [0, 2, 3]) {
    const amount = Math.min(reclassified, source[i] - overlap[i]);
    overlap[i] += amount;
    reclassified -= amount;
  }
  return overlap;
}

function emptyAggregate(meta) {
  return {
    day: meta.day,
    session: meta.session,
    harness: meta.harness,
    provider: meta.provider,
    model: meta.model,
    project: meta.project,
    tokens: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
      total: 0,
    },
    messages: 0,
    activeMs: 0,
    longestTaskMs: 0,
  };
}

function codexReferenceIndex(store) {
  const files = Object.values(store.files).filter((file) => file.adapter === "codex");
  const index = new Map();
  if (!files.some((file) => file.state.codexReferencedInterval)) return index;
  for (const file of files) {
    const id = file.state.codexPhysicalId ?? file.state.session;
    if (!id) continue;
    if (!index.has(id)) index.set(id, []);
    index.get(id).push(file);
  }
  return index;
}

function codexReferencedBaseline(index, base, visited = new Set()) {
  if (!base) return null;
  const [id, ordinal, offset] = base;
  if (visited.has(id)) return null;
  const next = new Set([...visited, id]);
  let result = null;
  for (const file of index.get(id) ?? []) {
    const endOrdinal = (file.lineNo || file.state.codexOrdinal || 0) + (file.state.codexHistoryBase?.[1] ?? 0);
    if (endOrdinal < ordinal ||
      ((file.state.codexDecodedBytes ?? file.offset) > 0 && (file.state.codexDecodedBytes ?? file.offset) < offset)) continue;
    const points = file.state.codexHistoryPoints ?? [];
    const point = points.findLast(([line, end]) => line <= ordinal && (!end || end <= offset));
    if (point && point[1] && ((point[0] === ordinal) !== (point[1] === offset))) continue;
    const history = point?.[2] ?? (file.state.codexHistoryBase && !file.state.codexFilteredHistory ?
      codexReferencedBaseline(index, file.state.codexHistoryBase, next) : [0, 0, 0, 0, 0]);
    if (!history) continue;
    if (result && String(result) !== String(history)) return null; // Conflicting parent copies.
    result = history;
  }
  return result;
}

// Compatibility for unavailable draft stores. Current links have only
// {key, revision}; historical checkpoint links may need draft evidence.
function resolveCodexLinks(store, charges, redirects) {
  const echoes = store._codexEchoes ?? codexEchoKeys(store);
  const preserved = codexCycleRoots(store, echoes, DEDUP_AUX_INDEX);
  const checkpoints = codexCheckpointEvidence(store, echoes, DEDUP_AUX_INDEX, (id) => dedupKeyFor("codex", "response", id));
  for (const key of echoes) {
    const snapshot = store.dedup[key];
    const echo = snapshot?.[DEDUP_AUX_INDEX]?.echo;
    const target = echo && store.dedup[echo.key];
    if (preserved.has(key) || !indexedUsageRow(store, target)) continue;
    const coverage = echo.total ? checkpoints.get(echo.key + "/" + echo.total)
      : echo.revision ? codexRevisionOverlap(snapshot.slice(2, 7), target.slice(2, 7)) : echo.covered;
    if (echo.total && !coverage) continue;
    const vector = snapshot.slice(2, 7).map((n, i) => Math.max(0, n - (coverage?.[i] ?? n)));
    charges.set(key, [vector, Number(!echo.revision && vector.some(Boolean))]);
    redirects.set(key, echo.key);
  }
}

// Resolve each carrier's accounting contribution before any dashboard rows
// are accumulated. A prefix's revision evidence can also settle an interval
// in a complementary fragment when both preserve the same record carrier.
function resolveCodexCharges(store) {
  const charges = new Map();
  const redirects = new Map();
  resolveCodexLinks(store, charges, redirects);
  const intervals = new Map();
  const aliases = new Map();
  const revisions = new Map();
  const parentIndex = codexReferenceIndex(store);
  const files = Object.values(store.files).filter((file) => file.adapter === "codex");
  for (const file of files) {
    for (const scope of Object.values(file.state.codexSpend ?? {})) {
      for (const [key, delta] of Object.entries(scope.revisionCarriers ?? {})) {
        // A retained pre-upgrade scope may still contain a duplicate's zero.
        if (!delta.some(Boolean)) continue;
        const old = revisions.get(key);
        if (!old || delta[0] + delta[3] < old[0] + old[3]) revisions.set(key, delta);
      }
    }
  }
  const spend = (v) => v ? codexRawInput(v) + v[1] : 0;
  for (const file of files) {
    const reference = file.state.codexReferencedInterval;
    const base = reference && reference.input?.inheritance !== "filtered" &&
      codexReferencedBaseline(parentIndex, file.state.codexHistoryBase);
    for (const scope of Object.values(file.state.codexSpend ?? {})) {
      // A copied history total precedes the first owned interval, but is not
      // included in its carrier depth. At equal depth prefer that baseline
      // to a clipped copy starting at the same child record. Later intervals
      // have their own history baseline; referenced forks resolve separately.
      let startsWithCopiedHistory = scope?.copiedHistory && !file.state.codexHistoryBase;
      for (const [key, observation] of Object.entries(scope?.intervals ?? {})) {
        const copiedBaseline = Boolean(startsWithCopiedHistory);
        startsWithCopiedHistory = false;
        const isReferenced = key === reference?.key;
        const evidence = scope.intervalInputs?.[key];
        if (!store.dedup[key] && !isReferenced && !evidence) continue;
        const interval = readCodexInterval(observation, TOKEN_FIELDS.length);
        if (!interval) continue;
        let [depth, residual] = interval;
        let input = evidence?.[0];
        if (isReferenced && (reference.input || base)) input = codexReferencedInput(reference, base || undefined);
        if (input && evidence && Object.values(evidence[1]).some((carrier) => revisions.has(carrier))) {
          const records = { ...input.records };
          const pending = [...(input.pending ?? [0, 0, 0, 0, 0])];
          for (const [id, carrier] of Object.entries(evidence[1])) {
            const delta = revisions.get(carrier);
            if (!delta || !records[id]) continue;
            for (let i = 0; i < pending.length; i++) pending[i] += delta[i] - records[id][i];
            records[id] = delta;
          }
          input = { ...input, pending, records };
        } else if (!isReferenced) input = null;
        if (input) {
          const raw = settleCodexInterval(input).charge;
          if (raw?.some(Boolean)) {
            const [input, read, write, output, reasoning] = raw;
            const cacheRead = Math.min(read, input);
            const cacheWrite = Math.min(write, input - cacheRead);
            residual = [input - cacheRead - cacheWrite, output, cacheRead, cacheWrite, reasoning];
          } else residual = 0;
        }
        const previous = intervals.get(key);
        const tieBetter = depth === -1 ? spend(residual) < spend(previous?.[1]) : spend(residual) > spend(previous?.[1]);
        const target = scope.intervalRows?.[key] ??
          (isReferenced || !store.dedup[key] || input?.target?.model !== "unknown" ? input?.target : undefined);
        const betterTarget = target && (!previous?.[3] || (previous[3].model === "unknown" && target.model !== "unknown"));
        const preferAtEqualDepth = previous && copiedBaseline !== previous[4] ? copiedBaseline
          : tieBetter || (previous && spend(residual) === spend(previous[1]) && betterTarget);
        if (!previous || depth > previous[0] || (depth === previous[0] && preferAtEqualDepth)) {
          intervals.set(key, [depth, residual, scope.intervalTargets?.[key], target, copiedBaseline]);
        }
      }
    }
    for (const [key, alias] of Object.entries(file.state.codexLegacyAliases ?? {})) {
      for (const candidate of [].concat(alias)) {
        const old = store.dedup[candidate];
        const owner = old && findFileById(store, old[0]);
        if (owner?.adapter === "codex" && owner.state.codexParserVersion <= 9) {
          aliases.set(key, candidate);
          break;
        }
      }
    }
  }
  const matchedAliases = new Set();
  for (const key of new Set([...intervals.keys(), ...aliases.keys()])) {
    const entry = store.dedup[key];
    const observation = intervals.get(key);
    if ((!entry && !observation?.[3]) || charges.has(key) || entry?.[DEDUP_AUX_INDEX]?.echo) continue;
    let residual = observation ? observation[1] : entry.slice(2, 7);
    let messages = Number(Boolean(residual));
    const alias = aliases.get(key);
    if (residual && alias && !matchedAliases.has(alias)) {
      const overlap = codexRevisionOverlap(residual, store.dedup[alias].slice(2, 7));
      residual = residual.map((n, i) => n - overlap[i]);
      matchedAliases.add(alias);
      messages = 0;
      redirects.set(key, alias);
    } else if (!residual && observation?.[2]) redirects.set(key, observation[2]);
    charges.set(key, [residual, messages, observation?.[3]]);
  }
  return { charges, redirects };
}

function resolveTaskRows(store, charges, redirects, shadowedTasks) {
  const resolved = [];
  const taskUsage = (key) => {
    const visited = new Set();
    while (redirects.has(key) && !visited.has(key)) {
      visited.add(key);
      key = redirects.get(key);
    }
    return charges.get(key)?.[2] ?? codexTaskRow(store, key);
  };
  for (const [key, entry] of Object.entries(store.tasks)) {
    if (!Array.isArray(entry) || shadowedTasks.has(key)) continue;
    const aux = entry[TASK_AUX_INDEX];
    let row = aux?.usageKey ? taskUsage(aux.usageKey) : indexedUsageRow(store, entry);
    for (const key of Object.values(aux?.copyTargets ?? {})) {
      const candidate = taskUsage(key);
      if (candidate && (!row || (row.model === "unknown" && candidate.model !== "unknown"))) row = candidate;
    }
    if (!row) continue;
    resolved.push([row, toNonNegInt(entry[2])]);
  }
  return resolved;
}

export function snapshotRows(store) {
  const { charges, redirects } = resolveCodexCharges(store);
  const shadowedTasks = new Set();
  const shadowedRows = new Set();
  const shadowedUsage = new Set();
  const rows = new Map();
  const aggregateFor = (row) => {
    const key = rowKey(row);
    if (!rows.has(key)) rows.set(key, emptyAggregate(row));
    return rows.get(key);
  };
  for (const file of Object.values(store.files)) {
    // v9 rows are the authoritative totals even when their auxiliary dedup
    // index has missing entries. Current Codex rows are settled below.
    if (file.adapter === "codex" && !(file.state.codexParserVersion <= 9)) continue;
    for (const row of file.rows ?? []) {
      const aggregate = aggregateFor(row);
      for (const field of TOKEN_FIELDS) aggregate.tokens[field] += toNonNegInt(row[field]);
      aggregate.messages += toNonNegInt(row.messages);
    }
  }
  const shadowOpenCodeV1 = (key, task) => {
    if (shadowedUsage.has(key)) return;
    const v1 = store.dedup[key];
    const row = indexedUsageRow(store, v1);
    if (!row) return;
    const aggregate = aggregateFor(row);
    for (let i = 0; i < TOKEN_FIELDS.length; i++) aggregate.tokens[TOKEN_FIELDS[i]] -= v1[i + 2];
    aggregate.messages -= 1;
    shadowedRows.add(aggregate);
    shadowedUsage.add(key);
    if (task) shadowedTasks.add(task);
  };
  for (const file of Object.values(store.files)) {
    if (file.adapter !== "opencode") continue;
    for (const [key, task] of file.state.opencodeV2Uncharged ?? []) shadowOpenCodeV1(key, task);
  }
  for (const [key, entry] of Object.entries(store.dedup)) {
    const owner = findFileById(store, entry?.[0]);
    if (owner?.adapter === "opencode" && key.startsWith(OPENCODE_V2_USAGE_PREFIX)) {
      shadowOpenCodeV1(key.slice(OPENCODE_V2_USAGE_PREFIX.length), entry[DEDUP_AUX_INDEX]?.openCodeV1Task);
    }
    if (owner?.adapter !== "codex" || owner.state.codexParserVersion <= 9) continue;
    const row = indexedUsageRow(store, entry);
    if (!row) continue;
    const [vector, messages, target] = charges.get(key) ?? [entry.slice(2, 7), 1];
    if (!messages && !vector?.some?.(Boolean)) continue;
    const aggregate = aggregateFor(target ?? row);
    for (let i = 0; i < TOKEN_FIELDS.length; i++) aggregate.tokens[TOKEN_FIELDS[i]] += vector?.[i] ?? 0;
    aggregate.messages += messages;
  }
  for (const [key, [vector, messages, target]] of charges) {
    if (store.dedup[key] || !target || !messages) continue;
    const aggregate = aggregateFor(target);
    for (let i = 0; i < TOKEN_FIELDS.length; i++) aggregate.tokens[TOKEN_FIELDS[i]] += vector[i];
    aggregate.messages += messages;
  }
  for (const [row, ms] of resolveTaskRows(store, charges, redirects, shadowedTasks)) {
    const aggregate = row.harness === "codex" ? aggregateFor(row) : rows.get(rowKey(row));
    if (!aggregate) continue;
    aggregate.activeMs += ms;
    if (ms > aggregate.longestTaskMs) aggregate.longestTaskMs = ms;
  }

  const out = [...rows.values()].filter((row) =>
    (row.harness !== "codex" && !shadowedRows.has(row)) || row.messages || row.activeMs || row.tokens.reasoning || tokenTotal(row.tokens));
  for (const row of out) {
    row.tokens.total = tokenTotal(row.tokens);
  }
  out.sort((a, b) => {
    return (
      a.day.localeCompare(b.day) ||
      a.session.localeCompare(b.session) ||
      a.harness.localeCompare(b.harness) ||
      a.provider.localeCompare(b.provider) ||
      a.model.localeCompare(b.model) ||
      a.project.localeCompare(b.project)
    );
  });
  return out;
}

function rowKey(row) {
  return JSON.stringify([
    row.day,
    row.session,
    row.harness,
    row.provider,
    row.model,
    row.project,
  ]);
}

function validRow(row) {
  return (
    isPlainObject(row) &&
    typeof row.day === "string" &&
    typeof row.session === "string" &&
    typeof row.harness === "string" &&
    typeof row.provider === "string" &&
    typeof row.model === "string" &&
    typeof row.project === "string" &&
    Number.isFinite(row.input) &&
    Number.isFinite(row.output) &&
    Number.isFinite(row.cacheRead) &&
    Number.isFinite(row.cacheWrite) &&
    Number.isFinite(row.reasoning) &&
    Number.isFinite(row.messages) &&
    row.input >= 0 &&
    row.output >= 0 &&
    row.cacheRead >= 0 &&
    row.cacheWrite >= 0 &&
    row.reasoning >= 0 &&
    row.messages >= 0
  );
}

function validateLoadedStore(store) {
  if (!isPlainObject(store) || store.version !== STORE_VERSION) {
    throw new Error("unsupported store version");
  }
  const configMigration = migrateLoadedConfig(normalizeConfig(store.config));
  store.config = configMigration.config;
  if (!isPlainObject(store.files) || !isPlainObject(store.dedup) || !isPlainObject(store.tasks)) {
    throw new Error("store collections are malformed");
  }
  if (!Number.isInteger(store.nextFileId) || store.nextFileId < 1) {
    throw new Error("store nextFileId is malformed");
  }
  const ids = new Set();
  let maxId = 0;
  for (const [key, entry] of Object.entries(store.files)) {
    if (!isPlainObject(entry)) throw new Error(`file entry ${key} is malformed`);
    if (!Number.isInteger(entry.id) || entry.id < 1) {
      throw new Error(`file entry ${key} has a bad id`);
    }
    if (ids.has(entry.id)) throw new Error(`duplicate file id ${entry.id}`);
    ids.add(entry.id);
    maxId = Math.max(maxId, entry.id);
    if (
      typeof entry.sourceId !== "string" ||
      typeof entry.path !== "string" ||
      typeof entry.adapter !== "string" ||
      !Number.isFinite(entry.size) ||
      entry.size < 0 ||
      !Number.isFinite(entry.mtimeMs) ||
      !Number.isFinite(entry.offset) ||
      entry.offset < 0 ||
      !Number.isFinite(entry.lineNo) ||
      entry.lineNo < 0
    ) {
      throw new Error(`file entry ${key} is malformed`);
    }
    if (!Array.isArray(entry.rows) || !entry.rows.every(validRow)) {
      throw new Error(`file entry ${key} has malformed rows`);
    }
    if (!Array.isArray(entry.tasks) || !entry.tasks.every((task) => typeof task === "string")) {
      throw new Error(`file entry ${key} has malformed tasks`);
    }
    if (!isPlainObject(entry.state)) {
      throw new Error(`file entry ${key} has malformed state`);
    }
    const uncharged = entry.state.opencodeV2Uncharged;
    if (uncharged !== undefined && (!Array.isArray(uncharged) || uncharged.some((pair) =>
      !Array.isArray(pair) || pair.length !== 2 || pair.some((digest) => typeof digest !== "string" || !/^[a-f0-9]{24}$/.test(digest))))) {
      throw new Error(`file entry ${key} has malformed OpenCode exclusions`);
    }
  }
  if (store.nextFileId <= maxId) {
    throw new Error("store nextFileId is behind existing files");
  }
  for (const [key, value] of Object.entries(store.dedup)) {
    const aux = value?.[DEDUP_AUX_INDEX];
    const echo = aux?.echo;
    const validAux =
      Array.isArray(value) &&
      (value.length === 7 ||
        (value.length === 8 && isPlainObject(aux) &&
          (((echo !== undefined || aux.openCodeV1Task !== undefined) && aux.copies === undefined && aux.meta === undefined) ||
            (Array.isArray(aux.copies) && aux.copies.every((id) => Number.isInteger(id)) && validAuxMeta(aux.meta)))));
    if (
      !Array.isArray(value) ||
      !validAux ||
      !Number.isInteger(value[0]) ||
      !Number.isInteger(value[1]) ||
      !value.slice(2, 7).every((number) => Number.isFinite(number) && number >= 0) ||
      (aux?.countMessage !== undefined && aux.countMessage !== false) ||
      (aux?.openCodeV1Task !== undefined && (typeof aux.openCodeV1Task !== "string" || !key.startsWith(OPENCODE_V2_USAGE_PREFIX))) ||
      (aux?.codexObserved !== undefined && (!isPlainObject(aux.codexObserved) ||
        !Object.values(aux.codexObserved).every((observation) => validAuxMeta(observation?.meta) &&
          Array.isArray(observation.tokens) && observation.tokens.length === TOKEN_FIELDS.length &&
          observation.tokens.every((n) => Number.isFinite(n) && n >= 0)))) ||
      (echo !== undefined && (!isPlainObject(echo) || typeof echo.key !== "string" || echo.key === key ||
        (echo.revision !== undefined && typeof echo.revision !== "boolean") ||
        (echo.total !== undefined && (!Array.isArray(echo.total) || echo.total.length !== TOKEN_FIELDS.length ||
          !echo.total.every((number) => Number.isFinite(number) && number >= 0))) ||
        (echo.covered !== undefined && (!Array.isArray(echo.covered) || echo.covered.length !== TOKEN_FIELDS.length ||
          !echo.covered.every((number) => Number.isFinite(number) && number >= 0)))))
    ) {
      throw new Error(`dedup entry ${key} is malformed`);
    }
  }
  // The draft v10 stored aliases on their modern target. Its readable files
  // are reindexed; don't treat old, unavailable history as a corrupt store.
  delete store.codexAliases;
  for (const [key, value] of Object.entries(store.tasks)) {
    const validAux =
      Array.isArray(value) &&
      (value.length === 5 ||
        (value.length === 6 &&
          isPlainObject(value[5]) &&
          Array.isArray(value[5].copies) &&
          value[5].copies.every((id) => Number.isInteger(id)) &&
          validAuxMeta(value[5].meta)));
    const aux = value?.[TASK_AUX_INDEX];
    const validUsageTarget = value?.[1] !== -1 || (
      typeof aux?.usageKey === "string" && aux.usageKey.length > 0 &&
      (aux.copyTargets === undefined || (isPlainObject(aux.copyTargets) &&
        Object.values(aux.copyTargets).every((target) => typeof target === "string")))
    );
    if (
      !Array.isArray(value) ||
      !validAux ||
      !validUsageTarget ||
      !Number.isInteger(value[0]) ||
      !Number.isInteger(value[1]) ||
      !Number.isFinite(value[2]) ||
      value[2] < 0 ||
      (value[3] !== 0 && value[3] !== 1) ||
      typeof value[4] !== "string"
    ) {
      throw new Error(`task entry ${key} is malformed`);
    }
  }
  return configMigration.migrated;
}

export async function loadStore(storePath, { readOnly = false } = {}) {
  const warnings = [];
  let errors = 0;
  if (!readOnly) await ensureParent(storePath);
  let text;
  try {
    text = await readFile(storePath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") {
      return { store: emptyStore(), warnings, errors, exists: false, dirty: true };
    }
    throw error;
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
    const migrated = validateLoadedStore(parsed);
    ensureStoreMeta(parsed);
    prepareStore(parsed);
    return { store: parsed, warnings, errors, exists: true, dirty: migrated };
  } catch (error) {
    // Filter changes are reads, not recovery operations. Leave preservation
    // and repair to the next lock-protected snapshot/configure operation.
    if (readOnly) {
      throw new Error("Insights store is corrupt; refresh to preserve and rebuild it.", { cause: error });
    }
    let backup;
    try {
      backup = await backupCorruptStore(storePath);
    } catch (backupError) {
      throw new Error(
        `insights store is corrupt and could not be preserved: ${error.message}; ${backupError.message}`,
        { cause: backupError },
      );
    }
    warnings.push(
      `Store was corrupt and has been preserved at ${backup}; a fresh store was started (${error.message}).`,
    );
    errors += 1;
    return {
      store: emptyStore(),
      warnings,
      errors,
      exists: true,
      corruptBackup: backup,
      dirty: true,
    };
  }
}

export async function saveStore(
  storePath,
  store,
  { completed = false, status, now = new Date() } = {},
) {
  const savedAt = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  ensureStoreMeta(store);
  store.lastScanAt = savedAt;
  const scan = store.scan;
  scan.updatedAt = savedAt;
  scan.generation = storeGeneration(store);
  if (status) scan.status = status;
  if (completed) {
    scan.status = "complete";
    scan.completedAt = savedAt;
    scan.currentFile = null;
    scan.pendingFile = null;
    scan.workerPid = null;
    scan.error = null;
    store.lastCompletedScanAt = savedAt;
  }
  await atomicWriteJson(storePath, store);
  // The presentation cache is derived from this exact committed store. Capture
  // the post-rename identity while the caller still holds writer authority so
  // an old cache can never be accepted for a newer atomic store revision. A
  // failure here must not fail the commit; prepare falls back to the store.
  try {
    const fingerprint = await storeRevisionFingerprint(storePath);
    await writePresentationCache(storePath, {
      savedAt, store, rows: snapshotRows(store), fingerprint,
    });
  } catch { /* the cache is an optional read accelerator */ }
  return savedAt;
}

export function dedupKeyFor(harness, ...parts) {
  return hashKey("usage", harness, ...parts);
}

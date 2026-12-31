/**
 * Reverse-engineered CLI schema, not a vendor API: gen_metadata #1.#19 is the
 * model and #1.#4 is usage. Usage #1+#2 is uncached input, #3 is total output
 * (including #10 reasoning), #5 is cache read, #9 is text output, #11 is response ID.
 * References: https://github.com/junhoyeo/tokscale/pull/713
 *             https://github.com/robinebers/openusage/pull/1139
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BLOB = 16 * 1024 * 1024;
const MAX_FIELDS = 100_000;

export function antigravityConversation(file) {
  return file.endsWith(".db")
    ? path.basename(file, ".db")
    : path.basename(path.dirname(path.dirname(path.dirname(file))));
}

// Keep uint64 fields exact, including unrelated sentinel values outside JS's safe range.
function varint(bytes, cursor) {
  let value = 0n;
  for (let shift = 0; shift < 70; shift += 7) {
    if (cursor.pos >= bytes.length) throw new Error("truncated protobuf varint");
    const byte = bytes[cursor.pos++];
    if (shift === 63 && byte > 1) throw new Error("protobuf uint64 overflow");
    value |= BigInt(byte & 127) << BigInt(shift);
    if (byte < 128) return value;
  }
}

function protobufFields(bytes) {
  const cursor = { pos: 0 };
  const out = [];
  while (cursor.pos < bytes.length) {
    if (out.length >= MAX_FIELDS) throw new Error("too many protobuf fields");
    const tag = varint(bytes, cursor);
    const number = Number(tag >> 3n), wire = Number(tag & 7n);
    if (number < 1 || number > 536870911) throw new Error("invalid protobuf tag");
    let value;
    if (wire === 0) value = varint(bytes, cursor);
    else if (wire === 1 || wire === 2 || wire === 5) {
      const size = wire === 2 ? Number(varint(bytes, cursor)) : wire === 1 ? 8 : 4;
      if (size > bytes.length - cursor.pos) {
        throw new Error("invalid protobuf length");
      }
      value = bytes.subarray(cursor.pos, cursor.pos + size);
      cursor.pos += size;
    } else throw new Error("unsupported protobuf wire type");
    out.push({ number, wire, value });
  }
  return out;
}

function blob(fields, number) {
  return fields.find((f) => f.number === number && f.wire === 2)?.value;
}
function integer(fields, number) {
  const value = fields.find((f) => f.number === number && f.wire === 0)?.value ?? 0n;
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("unsafe usage integer");
  return Number(value);
}
function text(bytes, max = 256) {
  if (!bytes || bytes.length === 0 || bytes.length > max) return "";
  const value = Buffer.from(bytes).toString("utf8");
  return /[\x00-\x1f\x7f\ufffd]/.test(value) ? "" : value;
}
function timestamp(bytes) {
  if (!bytes) return null;
  const fields = protobufFields(bytes);
  const seconds = integer(fields, 1), nanos = integer(fields, 2);
  const ms = seconds * 1000 + Math.floor(nanos / 1e6);
  return seconds > 0 && nanos < 1e9 && Number.isSafeInteger(ms) &&
    Number.isFinite(new Date(ms).getTime()) ? ms : null;
}
function durationMs(bytes) {
  if (!bytes) return null;
  try {
    const fields = protobufFields(bytes);
    const seconds = integer(fields, 1), nanos = integer(fields, 2);
    if (seconds < 0 || nanos < 0 || nanos >= 1e9) return null;
    const ms = seconds * 1000 + Math.floor(nanos / 1e6);
    return Number.isSafeInteger(ms) && ms >= 0 ? ms : null;
  } catch {
    return null;
  }
}
function responseId(usage) { return text(blob(usage, 11)); }
export function antigravityProvider(model) {
  // Model publisher, not the account/billing gateway used by Antigravity.
  if (model.startsWith("gemini-")) return "google";
  if (model.startsWith("claude-")) return "anthropic";
  return "unknown";
}

export function decodeAntigravityGeneration(bytes) {
  const outer = protobufFields(bytes);
  const packedSteps = blob(outer, 2);
  let step = null;
  if (packedSteps?.length) {
    const value = varint(packedSteps, { pos: 0 });
    if (value <= BigInt(Number.MAX_SAFE_INTEGER)) step = Number(value);
  }
  const generations = [];
  let recognizedUsage = false;
  for (const field of outer) {
    if (field.number !== 1 || field.wire !== 2) continue;
    const inner = protobufFields(field.value);
    const usageBytes = blob(inner, 4);
    if (!usageBytes) continue;
    const usage = protobufFields(usageBytes);
    recognizedUsage = true;
    const system = integer(usage, 1), input = integer(usage, 2);
    const output = integer(usage, 3), cacheRead = integer(usage, 5);
    const reasoning = integer(usage, 10), outputText = integer(usage, 9);
    if (!Number.isSafeInteger(system + input + output + cacheRead)) throw new Error("unsafe token total");
    if (outputText + reasoning !== output) throw new Error("inconsistent output accounting");
    // A system-prompt estimate alone is not measured request usage.
    if (input + output + cacheRead === 0) continue;
    // Field 11 is time-to-first-token (Duration) and field 12 is streaming
    // duration (Duration); decode best-effort so unexpected wire types never
    // obscure token accounting.
    const firstTokenMs = durationMs(blob(inner, 11));
    const streamingMs = durationMs(blob(inner, 12));
    const latencyMs = firstTokenMs !== null && streamingMs !== null && firstTokenMs + streamingMs > 0
      ? firstTokenMs + streamingMs
      : 0;
    generations.push({
      step, model: text(blob(inner, 19)) || "unknown", modelLabel: text(blob(inner, 21)) || "", responseId: responseId(usage),
      tokens: { input: system + input, output, cacheRead, cacheWrite: 0, reasoning },
      latencyMs,
      firstTokenMs: latencyMs > 0 ? firstTokenMs : 0,
    });
  }
  if (!recognizedUsage) throw new Error("unrecognized generation metadata");
  return generations;
}

export function sessionMetadata(bytes) {
  const fields = protobufFields(bytes);
  let project = "unknown";
  const workspace = blob(fields, 1);
  if (workspace) {
    const uri = text(blob(protobufFields(workspace), 1), 8192);
    try { if (uri.startsWith("file://")) project = fileURLToPath(uri); } catch { /* unknown */ }
  }
  return { timestamp: timestamp(blob(fields, 2)), project };
}

export function stepTimestamp(bytes, id) {
  if (!bytes || !id) return null;
  const fields = protobufFields(bytes);
  const usage = blob(fields, 9);
  // Trust a step timestamp only when it identifies the same response.
  if (!usage || responseId(protobufFields(usage)) !== id) return null;
  return timestamp(blob(fields, 1));
}

process.env.TZ = "UTC";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mergeDetectedSources } from "../engine/app/settings.mjs";
import { defaultConfig } from "../engine/stats/core/config.mjs";
import { canonicalProject } from "../engine/stats/projects.js";
import { ingestNativeLogs } from "../engine/ledger/native-ingest.mjs";
import { ensureLocalMachine, openLedger } from "../engine/ledger/schema.mjs";

const USAGE_COLUMNS = `
  model TEXT, provider_id TEXT, thread_id TEXT, date TEXT, timestamp TEXT, created_at TEXT,
  input_tokens INTEGER, output_tokens INTEGER, cached_input_tokens INTEGER,
  cache_write_input_tokens INTEGER, reasoning_tokens INTEGER, total_tokens INTEGER`;

function almaHome() {
  const home = mkdtempSync(path.join(os.tmpdir(), "um-alma-"));
  const dir = path.join(home, "Library", "Application Support", "alma");
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, "chat_threads.db"));
  db.exec(`
    CREATE TABLE providers (id TEXT PRIMARY KEY, name TEXT, type TEXT);
    CREATE TABLE workspaces (id TEXT PRIMARY KEY, path TEXT);
    CREATE TABLE chat_threads (id TEXT PRIMARY KEY, workspace_id TEXT);
    CREATE TABLE usage_records (id TEXT PRIMARY KEY, message_id TEXT, ${USAGE_COLUMNS});
    CREATE TABLE aux_usage_records (id TEXT PRIMARY KEY, purpose TEXT, ${USAGE_COLUMNS});
    INSERT INTO providers VALUES ('openai', 'OpenAI', 'openai'), ('codex-acp', 'Codex CLI (ACP)', 'acp'),
      ('custom-1', 'My Claude', 'acp'), ('custom-2', 'Some Agent', 'acp');
    INSERT INTO workspaces VALUES ('w1', '/Users/demo/code/orbit');
    INSERT INTO chat_threads VALUES ('t1', 'w1'), ('t2', NULL);
  `);
  const add = (table, id, extra, model, provider, thread, [input, output, cached, write, reasoning]) => db.prepare(
    `INSERT INTO ${table} VALUES (?, ?, ?, ?, ?, '2026-12-30', ?, '', ?, ?, ?, ?, ?, ?)`,
  ).run(id, extra, `${provider}:${model}`, provider, thread, "2026-12-30T09:00:00.000Z", input, output, cached, write, reasoning, input + output);
  return { home, db, add };
}

async function ingest(home) {
  const ledger = openLedger(path.join(home, "ledger.db"));
  try {
    const { machineId } = ensureLocalMachine(ledger, { displayName: "test" });
    const { sources } = await mergeDetectedSources(defaultConfig(), home);
    const stats = await ingestNativeLogs(ledger, { home, machineId, sources });
    return { stats, rows: ledger.prepare("SELECT * FROM usage_events ORDER BY event_id").all() };
  } finally {
    ledger.close();
  }
}

describe("Alma usage source", () => {
  it("reads Alma's own calls and keeps cached tokens apart from the input", async () => {
    const { home, db, add } = almaHome();
    try {
      add("usage_records", "u1", "m1", "gpt-5.4", "openai", "t1", [1000, 200, 600, 100, 50]);
      add("aux_usage_records", "a1", "tool", "gpt-5.4", "openai", "t2", [40, 10, 0, 0, 0]);
      const { rows } = await ingest(home);
      assert.deepEqual(rows.map((r) => r.event_id), ["alma:aux:a1", "alma:message:u1"]);
      const [aux, message] = rows;
      assert.equal(message.harness, "alma");
      assert.equal(message.model, "gpt-5.4");
      assert.equal(message.provider, "openai");
      assert.equal(message.session_id, "t1");
      assert.equal(message.project, "/Users/demo/code/orbit");
      assert.deepEqual(
        [message.input_tokens, message.cache_read_tokens, message.cache_write_tokens, message.output_tokens, message.reasoning_tokens],
        [300, 600, 100, 200, 50],
      );
      assert.ok(message.cost_usd > 0);
      assert.equal(aux.project, "unknown");
    } finally {
      db.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("skips chats on agents that keep their own logs, and keeps the rest", async () => {
    const { home, db, add } = almaHome();
    try {
      add("usage_records", "codex", "m1", "gpt-6", "codex-acp", "t1", [100, 10, 0, 0, 0]);
      add("usage_records", "removed", "m2", "acp", "claude-code-acp", "t1", [100, 10, 0, 0, 0]);
      add("usage_records", "renamed", "m3", "acp", "custom-1", "t1", [100, 10, 0, 0, 0]);
      add("usage_records", "other", "m4", "acp", "custom-2", "t1", [100, 10, 0, 0, 0]);
      const { rows } = await ingest(home);
      assert.deepEqual(rows.map((r) => r.event_id), ["alma:message:other"]);
    } finally {
      db.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("reads new rows once and counts nothing twice", async () => {
    const { home, db, add } = almaHome();
    try {
      add("usage_records", "u1", "m1", "gpt-5.4", "openai", "t1", [100, 10, 0, 0, 0]);
      assert.equal((await ingest(home)).stats.inserted, 1);
      assert.equal((await ingest(home)).stats.bySource.alma.skipped, 1);
      add("usage_records", "u2", "m2", "gpt-5.4", "openai", "t1", [100, 10, 0, 0, 0]);
      const again = await ingest(home);
      assert.equal(again.stats.inserted, 1);
      assert.equal(again.rows.length, 2);
    } finally {
      db.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("works with a database that has no usage tables yet", async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), "um-alma-"));
    const dir = path.join(home, ".config", "alma");
    mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(path.join(dir, "chat_threads.db"));
    db.exec("CREATE TABLE chat_threads (id TEXT PRIMARY KEY)");
    try {
      const { stats, rows } = await ingest(home);
      assert.equal(stats.errors, 0);
      assert.equal(rows.length, 0);
    } finally {
      db.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("groups Alma's project-less chats", () => {
    for (const p of [
      "/Users/demo/Documents/Alma/2026-12-30/chat-abc",
      "/Users/demo/Library/Application Support/alma/workspaces/default",
    ]) assert.equal(canonicalProject(p).key, "alma-chats");
    assert.notEqual(canonicalProject("/Users/demo/Documents/Alma/notes").key, "alma-chats");
  });
});

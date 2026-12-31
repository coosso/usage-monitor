import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACTIVE_S, IDLE_S, agentFetchDue, confirmedStates, dueAgents } from "../engine/limits/lib/activity.js";
import { newestActivity } from "../engine/helpers/agent-activity.mjs";

const NOW = 1_000_000;
const MIN = 60;

test("an agent used in the last 5 minutes is read again", () => {
  assert.equal(agentFetchDue({ now: NOW, fetchedAt: NOW - 5 * MIN, own: NOW - 2 * MIN, any: NOW - 2 * MIN }), true);
});

test("never more often than the normal interval", () => {
  assert.equal(agentFetchDue({ now: NOW, fetchedAt: NOW - 2 * MIN, own: NOW - 10, any: NOW - 10 }), false);
});

test("activity since the last reading is caught even when it is older than 5 minutes", () => {
  assert.equal(agentFetchDue({ now: NOW, fetchedAt: NOW - 20 * MIN, own: NOW - 10 * MIN, any: NOW - 10 * MIN }), true);
});

test("an agent idle between 5 minutes and an hour is left alone", () => {
  assert.equal(agentFetchDue({ now: NOW, fetchedAt: NOW - 8 * MIN, own: NOW - 10 * MIN, any: NOW - MIN }), false);
  assert.equal(agentFetchDue({ now: NOW, fetchedAt: NOW - 2 * IDLE_S, own: NOW - 30 * MIN, any: NOW - MIN }), true,
    "unless it was used after its last reading");
});

test("idle for an hour while another agent is in use: hourly", () => {
  const idle = { now: NOW, own: NOW - 2 * IDLE_S, any: NOW - MIN };
  assert.equal(agentFetchDue({ ...idle, fetchedAt: NOW - IDLE_S }), true);
  assert.equal(agentFetchDue({ ...idle, fetchedAt: NOW - 30 * MIN }), false);
  assert.equal(agentFetchDue({ now: NOW, own: null, any: NOW - MIN, fetchedAt: NOW - IDLE_S }), true, "never used here");
});

test("no agent used for an hour: nothing is read", () => {
  assert.equal(agentFetchDue({ now: NOW, fetchedAt: NOW - 3 * IDLE_S, own: NOW - 2 * IDLE_S, any: NOW - IDLE_S }), false);
  assert.equal(agentFetchDue({ now: NOW, fetchedAt: 0, own: null, any: null }), false);
});

test("dueAgents judges each agent against every agent's activity", () => {
  const claude = { id: "claude" }, codex = { id: "codex" }, agy = { id: "agy" };
  const activity = { claude: NOW - MIN, codex: NOW - 2 * IDLE_S, agy: NOW - 20 * MIN };
  const fetchedAt = { claude: NOW - ACTIVE_S, codex: NOW - IDLE_S, agy: NOW - 10 * MIN };
  assert.deepEqual(dueAgents([claude, codex, agy], activity, { now: NOW, fetchedAt }).map((p) => p.id), ["claude", "codex"]);
});

test("a skipped agent's reading is confirmed only when it wasn't used after it", () => {
  const st = (observedAt) => ({ report: { status: "ok", observedAt, windows: [] }, lastGood: null, installed: true });
  const states = { claude: st(NOW - 30 * MIN), codex: st(NOW - 30 * MIN), agy: { report: { status: "error" } } };
  const activity = { claude: NOW - 40 * MIN, codex: NOW - 20 * MIN, agy: null };
  const out = confirmedStates([{ id: "claude" }, { id: "codex" }, { id: "agy" }], activity, states, NOW);
  assert.deepEqual(Object.keys(out), ["claude"]);
  assert.equal(out.claude.confirmedAt, NOW);
  assert.equal(out.claude.report, states.claude.report);
});

test("the helper reports the newest write under each agent's folders", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-activity-"));
  try {
    const deep = join(home, ".claude/projects/-repo");
    mkdirSync(deep, { recursive: true });
    const older = join(deep, "a.jsonl"), newer = join(deep, "b.jsonl");
    writeFileSync(older, "{}\n");
    writeFileSync(newer, "{}\n");
    utimesSync(older, NOW - 100, NOW - 100);
    utimesSync(newer, NOW - 5, NOW - 5);
    assert.deepEqual(newestActivity({ claude: ["~/.claude/projects"], codex: ["~/.codex/sessions"] }, home), {
      claude: NOW - 5, codex: null,
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("dueAgents returns nothing when activity is unavailable", () => {
  const providers = [{ id: "claude" }, { id: "codex" }];
  assert.deepEqual(dueAgents(providers, null, { now: NOW, fetchedAt: {} }), []);
});

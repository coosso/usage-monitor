import assert from "node:assert/strict";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { prepareProviderKeys, readProviderBalance } from "../engine/helpers/account-balances.mjs";
import { QUOTA_GROUP } from "../engine/limits/lib/quota-groups.js";
import { PROVIDERS } from "../engine/limits/providers/index.js";
const deepseek = PROVIDERS.find((p) => p.id === "deepseek");

test("DeepSeek uses the local provider key and its official endpoint", async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), "provider-balances-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const dir = await prepareProviderKeys(dataDir);
  if (process.platform !== "win32") assert.equal((await stat(dir)).mode & 0o777, 0o700);
  await writeFile(join(dir, "deepseek.key"), "saved-example\n");
  let query;
  const request = async (url, opts) => {
    query = [String(url), opts.headers.Authorization, opts.redirect];
    return { ok: true, json: async () => ({ is_available: false, balance_infos: [{ currency: "CNY", total_balance: "0.00" }] }) };
  };
  const env = { DEEPSEEK_API_KEY: "env-example" };
  const response = await readProviderBalance({ id: "deepseek", dataDir, env, request });
  assert.deepEqual(query, ["https://api.deepseek.com/user/balance", "Bearer saved-example", "error"]);
  assert.deepEqual(response, { keySource: "saved", balances: ["0.00 CNY"] });
  await writeFile(join(dir, "deepseek.key"), "");
  assert.equal((await readProviderBalance({ id: "deepseek", dataDir, env, request })).keySource, "environment");
  assert.equal(query[1], "Bearer env-example");
  query = null;
  assert.equal(await readProviderBalance({ id: "deepseek", dataDir, env: {}, request }), null);
  assert.equal(query, null);
});

test("the API catalog separates subscription keys from pay-as-you-go keys", () => {
  assert.deepEqual(PROVIDERS.filter((p) => p.quotaGroup === QUOTA_GROUP.API_MODEL).map((p) => p.id), ["deepseek", "openrouter"]);
  assert.deepEqual(PROVIDERS.filter((p) => p.quotaGroup === QUOTA_GROUP.API_PLAN).map((p) => p.id), ["minimax-plan", "zhipu-plan", "kimi-plan"]);
});

test("a second key never borrows the vendor's legacy or environment credential", async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), "api-key-isolation-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const dir = await prepareProviderKeys(dataDir);
  await writeFile(join(dir, "deepseek.key"), "legacy-test");
  const credentialId = "api-deepseek-work";
  const env = { DEEPSEEK_API_KEY: "env-test" };
  const calls = [];
  const request = async (_url, { headers }) => {
    calls.push(headers.Authorization);
    return { ok: true, json: async () => ({ balance_infos: [{ currency: "CNY", total_balance: "2" }] }) };
  };
  assert.equal(await readProviderBalance({ id: "deepseek", credentialId, dataDir, env, request }), null);
  assert.equal(await readProviderBalance({ id: "openrouter", credentialId, dataDir, env, request }), null);
  assert.deepEqual(calls, []);
  await writeFile(join(dir, `${credentialId}.key`), "work-test");
  assert.equal((await readProviderBalance({ id: "deepseek", credentialId, dataDir, env, request })).keySource, "saved");
  assert.deepEqual(calls, ["Bearer work-test"]);
});

test("OpenRouter distinguishes account credits from an inference key budget", async () => {
  const env = { OPENROUTER_API_KEY: "openrouter-test" };
  const calls = [];
  const result = await readProviderBalance({ id: "openrouter", dataDir: tmpdir(), env, request: async (url, opts) => {
    calls.push([url, opts.headers.Authorization]);
    return url.endsWith("/credits") ? { ok: false, status: 403 } : {
      ok: true, json: async () => ({ data: { limit_remaining: 0, usage: 3 } }),
    };
  } });
  assert.deepEqual(calls.map(([url]) => url), ["https://openrouter.ai/api/v1/credits", "https://openrouter.ai/api/v1/key"]);
  assert.ok(calls.every(([, auth]) => auth === "Bearer openrouter-test"));
  assert.deepEqual(result, { keySource: "environment", balances: ["0.00 USD"], valueLabel: "quotaKeyBudget" });
});

test("subscription replies produce used percentages and preserve the reported windows", async (t) => {
  const env = { MINIMAX_PLAN_API_KEY: "test-mm", ZHIPU_PLAN_API_KEY: "test-z", KIMI_PLAN_API_KEY: "test-k" };
  const start = Date.UTC(2026, 11, 7);
  const five = start + 18000000;
  const fixtures = [
    ["minimax-plan", "https://www.minimaxi.com/v1/token_plan/remains", "Bearer test-mm", {
      base_resp: { status_code: 0 }, model_remains: [{ model_name: "general", start_time: start, end_time: five,
        current_interval_total_count: 100, current_interval_usage_count: 25 }],
    }, 75],
    ["zhipu-plan", "https://open.bigmodel.cn/api/monitor/usage/quota/limit", "test-z", {
      success: true, data: { limits: [{ type: "TOKENS_LIMIT", unit: 3, percentage: 42, nextResetTime: five }] },
    }, 42],
    ["kimi-plan", "https://api.kimi.com/coding/v1/usages", "Bearer test-k", {
      usages: { limit_5h: { used_ratio: 0, reset_time: new Date(five).toISOString() } },
      limits: [{ window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" }, detail: { limit: "100", remaining: "80" } }],
    }, 20],
  ];
  const dataDir = await mkdtemp(join(tmpdir(), "provider-plans-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  for (const [id, endpoint, auth, body, percent] of fixtures) {
    let sent;
    const result = await readProviderBalance({ id, dataDir, env, request: async (url, opts) => {
      sent = [url, opts.headers.Authorization];
      return { ok: true, json: async () => body };
    } });
    assert.deepEqual(sent, [endpoint, auth]);
    assert.equal(result.windows[0].percent, percent);
    assert.equal(result.windows[0].resetsAt, five / 1000);
    assert.equal(result.windows[0].short, "5h");
  }
});

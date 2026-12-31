// Reads the quotas of the subscriptions and API accounts. The last readings
// are kept for the cards; those of subscriptions also go into the ledger,
// where the plan analysis finds them.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { newestActivity } from "../helpers/agent-activity.mjs";
import { keyFile, providerEnvKey, readProviderBalance } from "../helpers/account-balances.mjs";
import { fetchAllQuotas } from "../helpers/agy-accounts.mjs";
import { loadCurrentAccountResolver } from "../ledger/account-resolver.mjs";
import { recordLiveLimitReport } from "../ledger/quota-store.mjs";
import { ensureLocalMachine } from "../ledger/schema.mjs";
import { activityRootsById, confirmedStates, dueAgents } from "../limits/lib/activity.js";
import { apiVendorOf, withApiAccounts } from "../limits/lib/api-accounts.js";
import { NEVER_FETCHED, crashedState, fetchedState } from "../limits/lib/fetch-state.js";
import { isApiQuota } from "../limits/lib/quota-groups.js";
import { PROVIDERS } from "../limits/providers/index.js";
import { atomicWriteJson } from "../stats/core/util.mjs";
import { askClaude, askCodex } from "./agent-cli.mjs";
import { loadPrefs } from "./settings.mjs";

const AGENTS = PROVIDERS.filter((p) => !isApiQuota(p));
const BALANCES_EVERY_S = { open: 5 * 60, idle: 30 * 60 };

const statesFile = (ctx) => path.join(ctx.dataDir, "app-quotas.json");

export function loadQuotas(ctx) {
  try {
    return JSON.parse(readFileSync(statesFile(ctx), "utf8")).states ?? {};
  } catch {
    return {};
  }
}

const READ = {
  claude: () => askClaude(),
  codex: (ctx) => askCodex(ctx),
  async agy(ctx) {
    const { exitCode, payload } = await fetchAllQuotas(ctx.dataDir, ctx.home, ctx.agyDeps);
    return { code: exitCode ?? 0, stdout: payload == null ? "" : JSON.stringify(payload) };
  },
};

const apiAccountsOf = (ctx) => withApiAccounts(PROVIDERS, loadPrefs(ctx).apiAccounts).filter(isApiQuota);

async function readBalance(ctx, account) {
  const reply = await readProviderBalance({ id: apiVendorOf(account), credentialId: account.id, dataDir: ctx.dataDir });
  return { code: reply ? 0 : 127, stdout: JSON.stringify(reply) };
}

/**
 * Reads the quotas that can have moved: those of agents in use, and API
 * accounts at their own pace. `force` reads them all; `read` stands in for the
 * agents' commands in tests.
 */
export async function refreshQuotas(ctx, db, { force = false, open = false, read = READ } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const states = loadQuotas(ctx);
  const activity = newestActivity(activityRootsById(AGENTS), ctx.home);
  const fetchedAt = Object.fromEntries(Object.entries(states).map(([id, state]) => [id, state.fetchedAt ?? 0]));
  const never = AGENTS.filter((p) => !fetchedAt[p.id]);
  const due = new Set(force ? AGENTS : [...never, ...dueAgents(AGENTS, activity, { now, fetchedAt })]);
  const every = open ? BALANCES_EVERY_S.open : BALANCES_EVERY_S.idle;
  const accounts = apiAccountsOf(ctx);
  const dueAccounts = accounts.filter((a) => force || now - (fetchedAt[a.id] ?? 0) >= every);
  if (due.size + dueAccounts.length === 0) return { states, read: [] };

  const readings = await Promise.all([...due, ...dueAccounts].map(async (provider) => {
    const before = states[provider.id] ?? NEVER_FETCHED;
    try {
      const result = await (isApiQuota(provider) ? readBalance(ctx, provider) : read[provider.id](ctx));
      return [provider.id, { ...fetchedState(before, provider, result, now), fetchedAt: now }];
    } catch (error) {
      return [provider.id, { ...crashedState(before, provider, error, now), fetchedAt: now }];
    }
  }));
  const known = new Set([...AGENTS, ...accounts].map((p) => p.id));
  const next = {
    ...Object.fromEntries(Object.entries(states).filter(([id]) => known.has(id))),
    ...confirmedStates(AGENTS.filter((p) => !due.has(p)), activity, states, now),
    ...Object.fromEntries(readings),
  };
  const good = [...due].filter((p) => next[p.id].report?.status === "ok");
  if (good.length) {
    const resolver = await loadCurrentAccountResolver(ctx.home);
    const { machineId } = ensureLocalMachine(db);
    for (const { id } of good) recordLiveLimitReport(db, { providerId: id, report: next[id].report, machineId, resolver });
  }
  await atomicWriteJson(statesFile(ctx), { states: next });
  return { states: next, read: readings.map(([id]) => id) };
}

/** Forgets a reading, so that the next refresh takes it again. */
export async function forgetQuota(ctx, id) {
  const { [id]: _gone, ...states } = loadQuotas(ctx);
  await atomicWriteJson(statesFile(ctx), { states });
}

/** Every API account there is a place for, and where its key comes from; never the key. */
export function apiKeys(ctx) {
  return apiAccountsOf(ctx).map((account) => ({
    id: account.id,
    vendor: apiVendorOf(account),
    vendorName: account.vendorName ?? account.name,
    name: account.accountName ?? "",
    logo: account.logo,
    source: existsSync(keyFile(ctx.dataDir, account.id)) ? "saved"
      : apiVendorOf(account) === account.id && process.env[providerEnvKey(account.id)]?.trim() ? "environment" : null,
  }));
}

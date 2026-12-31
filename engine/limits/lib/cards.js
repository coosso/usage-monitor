// What the quota cards show, from the accounts' last readings. Pure: the pages
// work it out themselves, so the time left moves on between readings.
import { PROVIDERS } from "../providers/index.js";
import { withApiAccounts } from "./api-accounts.js";
import { isApiQuota } from "./quota-groups.js";

const STALE_AFTER_S = 15 * 60;
const HOT = 90;
const WARN = 70;
// How far use may run ahead of the clock before it counts as too fast.
const PACE_MARGIN = 10;

// Codex reports its plans by id; these are the names it shows for them itself.
const CODEX_PLANS = { prolite: "Pro 100", pro: "Pro 200", promax: "Pro 500" };
export function planLabel(providerId, plan) {
  if (!plan) return null;
  return (providerId === "codex" && CODEX_PLANS[plan]) || plan.charAt(0).toUpperCase() + plan.slice(1);
}

export const levelOf = (used) => (used >= HOT ? "hot" : used >= WARN ? "warn" : "ok");

/** A window as a meter: how much is used, and how much of its time has gone. */
function meterOf(w, now) {
  const over = w.resetsAt != null && w.resetsAt <= now;
  const used = over ? null : Math.min(100, Math.max(0, w.percent));
  const elapsed = over || w.resetsAt == null || !w.durationSec ? null
    : Math.min(1, Math.max(0, 1 - (w.resetsAt - now) / w.durationSec));
  return {
    id: w.id, name: w.long, used, elapsed, over,
    level: used == null ? "ok" : levelOf(used),
    pace: elapsed == null ? null : used > elapsed * 100 + PACE_MARGIN ? "fast" : used < elapsed * 100 - PACE_MARGIN ? "slow" : "even",
    resetsAtMs: w.resetsAt == null || over ? null : w.resetsAt * 1000,
  };
}

const minorOf = (w) => w.offBarByDefault === true;

/**
 * One card per account that has been read or is being read. `hidden` names
 * accounts, or single windows as "account:window". Other vendors' models in
 * Antigravity stay out unless `shown` names them.
 */
export function quotaCards(states, now, { apiAccounts = null, hidden = [], shown = [] } = {}) {
  return withApiAccounts(PROVIDERS, apiAccounts).map((provider) => {
    const { id } = provider;
    const state = states?.[id];
    if (hidden.includes(id) || state?.installed === false) return null;
    const report = state?.report ?? null;
    const reading = report?.status === "ok" ? report : state?.lastGood ?? null;
    if (isApiQuota(provider) && !report?.keySource) return null;
    const visible = (w) => (minorOf(w) ? shown.includes(`${id}:${w.id}`) : !hidden.includes(`${id}:${w.id}`));
    const metersOf = (windows) => (windows ?? []).filter(visible).map((w) => meterOf(w, now));
    const readAt = Math.max(reading?.observedAt ?? 0, state?.confirmedAt ?? 0);
    return {
      id,
      name: provider.name,
      logo: provider.logo,
      api: isApiQuota(provider),
      loading: !report,
      plan: planLabel(id, reading?.plan),
      meters: metersOf(reading?.windows),
      balance: reading?.balance ?? null,
      balanceKind: reading?.valueLabel ?? null,
      readAtMs: reading ? readAt * 1000 : null,
      stale: reading != null && now - readAt > STALE_AFTER_S,
      problem: report && report.status !== "ok" ? report.message : null,
      // Antigravity can have several accounts signed in, one of them active.
      canSwitch: reading?.canSwitch === true,
      accounts: (reading?.accounts?.length ?? 0) > 1 ? reading.accounts.map((a) => ({
        id: a.id, label: a.label || a.email || a.id, active: a.active, problem: a.status === "ok" ? null : a.message, meters: metersOf(a.windows),
      })) : [],
    };
  }).filter(Boolean);
}

/** The window closest to running out, of the accounts whose quota has limits. */
export function tightest(cards) {
  let best = null;
  for (const card of cards) {
    if (card.api) continue;
    for (const meter of card.meters) {
      if (meter.used != null && (!best || meter.used > best.meter.used)) best = { card, meter };
    }
  }
  return best;
}

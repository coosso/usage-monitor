// The plan analysis, cut down to what the pages draw of each subscription.
import { planLabel } from "../limits/lib/cards.js";

const TOTALS = ["tokens", "nonCacheTokens", "input", "output", "cacheRead", "cacheWrite", "reasoning", "requests", "cost"];
const pick = (from, keys) => (from ? Object.fromEntries(keys.filter((key) => from[key] != null).map((key) => [key, from[key]])) : null);

/**
 * What a full week would hold is a guess from the part that was used, and from
 * a small part a wild one: it is never put above the most that was really used
 * in a week on the same plan.
 */
const withinPeak = (guess, peak) => (guess && peak
  ? { ...guess, tokens: Math.min(guess.tokens, peak.tokens), nonCacheTokens: Math.min(guess.nonCacheTokens, peak.nonCacheTokens) }
  : guess);

/** A week, or the average or fullest of them. `peaks` are the most used in a week on each plan. */
function cycleOf(view, peaks = {}) {
  if (!view) return null;
  const peak = peaks[view.plan ?? ""];
  return {
    ...pick(view, [
      "mode", "sourceKind", "sampleCount", "startMs", "endMs", "resetsAtMs", "isCurrent", "telemetry", "status",
      "manualExhausted", "exhausted", "qualified", "plan", "mixRate",
    ]),
    peakPercent: Number.isFinite(view.peakPercent) ? view.peakPercent : null,
    actual: pick(view.actual, TOTALS),
    estimatedFull: withinPeak(pick(view.estimatedFull, ["tokens", "nonCacheTokens", "rough"]), peak),
    planFull: withinPeak(pick(view.planFull, ["tokens", "nonCacheTokens"]), peak),
    baseline: pick(view.baseline, ["model", "effort"]),
    primaryBenchmark: pick(view.primaryBenchmark, ["model", "effort", "tokens", "nonCacheTokens", "tokenShare"]),
    fiveHourStats: { cycleCount: view.fiveHourStats?.cycleCount ?? 0 },
    models: (view.models ?? []).map((row) => pick(row, ["model", "effort", ...TOTALS])),
    efforts: (view.efforts ?? []).map((row) => pick(row, ["effort", "tokens", "nonCacheTokens", "tokenShare"])),
  };
}

/** The accounts with a week on record, each with its weeks newest first. */
export function planAccounts(planUsage) {
  return (planUsage?.accounts ?? []).map((account) => {
    const pool = account.pools?.[account.defaultPool];
    if (!pool?.windows7d?.length) return null;
    const { peakFull, avgActual } = pool.summaryViews ?? {};
    const week = (view) => cycleOf(view, pool.cycleStats?.planPeaks);
    return {
      id: account.id,
      harness: account.harness,
      name: account.name,
      label: account.accountLabel || account.email || "",
      plan: planLabel(account.harness, account.plan),
      severalPlans: new Set(pool.windows7d.map((w) => w.plan)).size > 1,
      poolId: account.defaultPool,
      samples: pool.calibration?.["7d"]?.sampleCount ?? 0,
      // Over every week on record, also those too old to be drawn.
      life: pick(pool.cycleStats, ["sinceMs", "tokens", "nonCacheTokens", "peakTokens", "peakNonCacheTokens"]),
      windows7d: pool.windows7d.map(week),
      summaryViews: { peakFull: week(peakFull), avgActual: week(avgActual) },
    };
  }).filter(Boolean);
}

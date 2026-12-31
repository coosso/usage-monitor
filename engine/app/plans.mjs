// The plan analysis, cut down to what the pages draw of each subscription.
import { planLabel } from "../limits/lib/cards.js";

const TOTALS = ["tokens", "nonCacheTokens", "input", "output", "cacheRead", "cacheWrite", "reasoning", "requests", "cost"];
const pick = (from, keys) => (from ? Object.fromEntries(keys.filter((key) => from[key] != null).map((key) => [key, from[key]])) : null);

/** A week, or the average or fullest of them. */
function cycleOf(view) {
  if (!view) return null;
  return {
    ...pick(view, [
      "mode", "sourceKind", "sampleCount", "startMs", "endMs", "resetsAtMs", "isCurrent", "telemetry", "status",
      "manualExhausted", "exhausted", "qualified", "plan", "mixRate",
    ]),
    peakPercent: Number.isFinite(view.peakPercent) ? view.peakPercent : null,
    actual: pick(view.actual, TOTALS),
    estimatedFull: pick(view.estimatedFull, ["tokens", "nonCacheTokens", "rough"]),
    planFull: pick(view.planFull, ["tokens", "nonCacheTokens"]),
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
      windows7d: pool.windows7d.map(cycleOf),
      summaryViews: { peakFull: cycleOf(peakFull), avgActual: cycleOf(avgActual) },
    };
  }).filter(Boolean);
}

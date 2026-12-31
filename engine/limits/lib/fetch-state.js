import { errorReport } from "./report.js";

export const NOT_FOUND_EXIT_CODE = 127;
export const NEVER_FETCHED = { report: null, lastGood: null, installed: null };

/** An account's state after a reading: the report, and the last good one to show while it fails. */
function nextState(prev, report) {
  const lastGood = prev?.lastGood ?? null;
  if (report.status === "ok") return { report, lastGood: report, installed: true };
  const { fallback } = report;
  const fresher = fallback?.observedAt != null && (!lastGood || fallback.observedAt > lastGood.observedAt);
  return { report, lastGood: fresher ? fallback : lastGood, installed: true };
}

export function fetchedState(prev, provider, result, now) {
  if (result.code === NOT_FOUND_EXIT_CODE) return { report: null, lastGood: prev?.lastGood ?? null, installed: false };
  return nextState(prev, provider.parse(result.stdout, now));
}

export const crashedState = (prev, provider, error, now) => nextState(prev, errorReport(provider.name, String(error?.message ?? error), now));

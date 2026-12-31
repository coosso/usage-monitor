// Pure maths behind the model → thinking effort flow and the plan summary cards.
import { effortRank } from "../shared/effort.js";

// A model or effort under this part of the whole is not drawn on its own.
const MINOR_SHARE_THRESHOLD = 0.005;

export function trueCacheHitRate(obj) {
  if (!obj) return 0;
  const totalIn = (obj.input ?? 0) + (obj.cacheRead ?? 0) + (obj.cacheWrite ?? 0);
  return totalIn > 0 ? (obj.cacheRead ?? 0) / totalIn : 0;
}

export function pickTokens(obj, includeCache) {
  if (!obj) return 0;
  return includeCache ? (obj.tokens ?? 0) : (obj.nonCacheTokens ?? 0);
}

export function prepareFlowData(viewObj, includeCache) {
  const totalTok = pickTokens(viewObj.actual, includeCache);
  const rawModels = new Map();
  const minorItems = [];
  let minorTokens = 0;

  for (const row of viewObj.models ?? []) {
    const tok = pickTokens(row, includeCache);
    if (tok <= 0) continue;
    let entry = rawModels.get(row.model);
    if (!entry) {
      entry = { model: row.model, tokens: 0, requests: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, cost: 0, rows: [] };
      rawModels.set(row.model, entry);
    }
    entry.tokens += tok;
    entry.requests += row.requests ?? 0;
    entry.input += row.input ?? 0;
    entry.output += row.output ?? 0;
    entry.cacheRead += row.cacheRead ?? 0;
    entry.cacheWrite += row.cacheWrite ?? 0;
    entry.reasoning += row.reasoning ?? 0;
    entry.cost += row.cost ?? 0;
    entry.rows.push({ ...row, displayTokens: tok });
  }

  const sortedModels = [...rawModels.values()].sort((a, b) => b.tokens - a.tokens || b.requests - a.requests);
  const keptModels = [];
  const effortTotals = new Map();
  const links = [];
  let keptTotal = 0;

  for (let i = 0; i < sortedModels.length; i += 1) {
    const m = sortedModels[i];
    const mShare = totalTok > 0 ? m.tokens / totalTok : 0;
    if (i > 0 && mShare < MINOR_SHARE_THRESHOLD) {
      minorTokens += m.tokens;
      minorItems.push({ model: m.model, effort: null, tokens: m.tokens, share: mShare });
      continue;
    }

    const keptRows = [];
    for (const r of [...m.rows].sort((a, b) => effortRank(a.effort) - effortRank(b.effort))) {
      const of7d = totalTok > 0 ? r.displayTokens / totalTok : 0;
      const withinM = m.tokens > 0 ? r.displayTokens / m.tokens : 0;
      if (m.rows.length > 1 && of7d < MINOR_SHARE_THRESHOLD && (r.effort === "unspecified" || withinM < 0.01)) {
        minorTokens += r.displayTokens;
        minorItems.push({ model: m.model, effort: r.effort, tokens: r.displayTokens, share: of7d });
        continue;
      }
      keptRows.push(r);
    }
    if (keptRows.length === 0 && m.rows.length > 0) keptRows.push(m.rows[0]);

    let mKeptTok = 0;
    for (const r of keptRows) {
      mKeptTok += r.displayTokens;
      keptTotal += r.displayTokens;
      let et = effortTotals.get(r.effort);
      if (!et) {
        et = { effort: r.effort, tokens: 0, requests: 0, output: 0, reasoning: 0, input: 0, cacheRead: 0, cacheWrite: 0 };
        effortTotals.set(r.effort, et);
      }
      et.tokens += r.displayTokens;
      et.requests += r.requests ?? 0;
      et.output += r.output ?? 0;
      et.reasoning += r.reasoning ?? 0;
      et.input += r.input ?? 0;
      et.cacheRead += r.cacheRead ?? 0;
      et.cacheWrite += r.cacheWrite ?? 0;
      links.push({ model: m.model, effort: r.effort, tokens: r.displayTokens, row: r });
    }
    keptModels.push({ ...m, keptTokens: mKeptTok, share: totalTok > 0 ? mKeptTok / totalTok : 0 });
  }

  const effortNodes = [...effortTotals.values()]
    .map((e) => ({ ...e, share: totalTok > 0 ? e.tokens / totalTok : 0 }))
    .sort((a, b) => effortRank(a.effort) - effortRank(b.effort));

  return { keptModels, effortNodes, links, keptTotal, totalTok, minorItems, minorTokens };
}

export function layoutVerticalNodes(nodes, totalVal, gapPct = 4) {
  const n = nodes.length;
  if (n === 0 || totalVal <= 0) return [];
  const totalGap = gapPct * Math.max(0, n - 1);
  const avail = Math.max(20, 100 - totalGap);
  const minH = Math.min(8, avail / Math.max(1, n * 2));

  const rawHeights = nodes.map((nd) => Math.max(minH, (nd.val / totalVal) * avail));
  const rawSum = rawHeights.reduce((s, h) => s + h, 0);
  const scale = rawSum > 0 ? avail / rawSum : 1;

  const out = [];
  let y = 0;
  for (let i = 0; i < n; i += 1) {
    const h = rawHeights[i] * scale;
    out.push({ ...nodes[i], y0: y, y1: y + h, h, cursor: y });
    y += h + gapPct;
  }
  return out;
}

export function solveLabelPositions(nodes, totalH, labelH = 34, minGap = 4) {
  if (!nodes.length) return [];
  const step = labelH + minGap;
  const effH = nodes.length * step - minGap > totalH
    ? Math.max(15, Math.floor((totalH - minGap * (nodes.length - 1)) / nodes.length))
    : labelH;
  const effStep = effH + minGap;
  const tops = nodes.map((nd) => {
    const midPx = ((nd.y0 + nd.y1) / 200) * totalH;
    return Math.max(0, Math.min(totalH - effH, midPx - effH / 2));
  });
  for (let i = 1; i < tops.length; i += 1) {
    if (tops[i] < tops[i - 1] + effStep) tops[i] = tops[i - 1] + effStep;
  }
  const last = tops.length - 1;
  if (tops[last] > totalH - effH) {
    tops[last] = Math.max(0, totalH - effH);
    for (let i = last - 1; i >= 0; i -= 1) {
      if (tops[i] > tops[i + 1] - effStep) tops[i] = Math.max(0, tops[i + 1] - effStep);
    }
  }
  return tops.map((y) => Math.round(y));
}

export function comboShareRate(pb, actual, includeCache) {
  if (!pb) return null;
  if (includeCache) {
    return Number.isFinite(pb.tokenShare) && pb.tokenShare > 0 ? Math.min(1, pb.tokenShare) : null;
  }
  const totNC = actual?.nonCacheTokens ?? 0;
  if (totNC > 0 && pb.nonCacheTokens > 0) return Math.min(1, pb.nonCacheTokens / totNC);
  return Number.isFinite(pb.tokenShare) && pb.tokenShare > 0 ? Math.min(1, pb.tokenShare) : null;
}

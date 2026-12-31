// What the pages show, worked out from the ledger's rows. Pure: no page, no
// engine, so the tests run it in Node.
import {
  THIS_COMPUTER, addDays, clockAt, compareChange, intensityLevel, leaderboard, parseDay, rowTokenTotal, startOfWeek, streakStats, topAgentId,
} from "../engine/stats/analytics.js";
import { agentDetail, agentList } from "../engine/stats/agents.js";
import { canonicalProject, isRollupSession, projectDetail, projectList } from "../engine/stats/projects.js";
import { metricOfRow, metricOfSlot } from "../engine/stats/series.js";

export const PERIODS = ["day", "week", "month", "year", "all"];
export const METRICS = ["tokens", "cost", "requests", "active"];
export const HEAT_MODES = ["daily", "weekly", "cumulative"];
/** The filters each page has; a filter keeps its value for the other pages that show it. */
export const PAGE_FILTERS = {
  overview: ["device"],
  models: ["device", "agent", "provider", "model"],
  agents: ["device", "project"],
  projects: ["device", "agent"],
};
export const NO_PROJECT = "unknown";
export const OTHER = "Other";
export { THIS_COMPUTER };

const DAY_MS = 86400000;
const PERIOD_DAYS = { day: 1, week: 7, month: 30, year: 365 };
const HEAT_DAYS = 365;
const STACK_LIMIT = 7;
const PROJECT_HUES = 8;

const daysBetween = (start, end) => Math.round((parseDay(end) - parseDay(start)) / DAY_MS);

/** The days a period covers, up to today; all of them from the first on record. */
export const periodStart = (period, today) => (PERIOD_DAYS[period] ? addDays(today, 1 - PERIOD_DAYS[period]) : null);

/** As many days again before them, to compare with. */
export function previousRange(period, today) {
  const days = PERIOD_DAYS[period];
  return days ? { start: addDays(today, 1 - 2 * days), end: addDays(today, -days) } : null;
}

const projects = new Map();
function projectOf(path) {
  const raw = String(path ?? "");
  if (!projects.has(raw)) {
    const { key, name } = canonicalProject(raw);
    projects.set(raw, { key: key ?? NO_PROJECT, name: name ?? "" });
  }
  return projects.get(raw);
}

const KEY_OF = {
  agent: (row) => row.harness || "unknown",
  provider: (row) => row.provider || "unknown",
  model: (row) => row.model || "unknown",
  project: (row) => projectOf(row.project).key,
  device: (row) => row.machine ?? THIS_COMPUTER,
};

export function filterRows(rows, filters = {}) {
  const wanted = Object.keys(KEY_OF).filter((field) => filters[field] != null);
  return wanted.length ? rows.filter((row) => wanted.every((field) => KEY_OF[field](row) === filters[field])) : rows;
}

const within = (rows, start, end) => rows.filter((row) => (start == null || row.day >= start) && row.day <= end);

/** The groups of a field, largest first: what each adds up to, and its part of the whole. */
export function groupRows(rows, field, metric, includeCache = true) {
  const groups = new Map();
  let total = 0;
  for (const row of rows) {
    const key = KEY_OF[field](row);
    if (!groups.has(key)) {
      groups.set(key, { key, name: field === "project" ? projectOf(row.project).name : key, provider: row.provider, value: 0, tokens: 0, cost: 0, requests: 0 });
    }
    const group = groups.get(key);
    const value = metricOfRow(row, metric, includeCache);
    group.value += value;
    group.tokens += rowTokenTotal(row, includeCache);
    group.cost += row.cost ?? 0;
    group.requests += row.messages ?? 0;
    total += value;
  }
  return [...groups.values()]
    .map((group) => ({ ...group, share: total > 0 ? group.value / total : 0 }))
    .sort((a, b) => b.value - a.value || b.tokens - a.tokens || a.key.localeCompare(b.key));
}

/** The values a filter offers, given the page's other filters. */
export function filterOptions(rows, field, filters, includeCache = true) {
  const { [field]: chosen, ...others } = filters;
  const options = groupRows(filterRows(rows, others), field, "tokens", includeCache);
  if (chosen != null && !options.some((o) => o.key === chosen)) options.push({ key: chosen, name: chosen, tokens: 0 });
  return options;
}

const TOKEN_KEYS = ["input", "output", "cacheRead", "cacheWrite", "reasoning"];

export function summarize(rows, includeCache = true) {
  const sum = { tokens: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, cost: 0, requests: 0, sessions: 0, activeMs: 0, longestMs: 0 };
  const sessions = new Set();
  for (const row of rows) {
    sum.tokens += rowTokenTotal(row, includeCache);
    for (const key of TOKEN_KEYS) sum[key] += row.tokens?.[key] ?? 0;
    sum.cost += row.cost ?? 0;
    sum.requests += row.messages ?? 0;
    sum.activeMs += row.busyMs ?? 0;
    sum.longestMs = Math.max(sum.longestMs, row.longestTaskMs ?? 0);
    if (!isRollupSession(row.session)) sessions.add(`${row.machine ?? ""}\u0000${row.session}`);
  }
  sum.sessions = sessions.size;
  // As Herdr counts it: of the input that could have come from the cache.
  const prompt = sum.input + sum.cacheRead;
  sum.cacheHit = prompt > 0 ? sum.cacheRead / prompt : null;
  return sum;
}

export function peakOf(rows, metric, includeCache = true) {
  const days = new Map();
  for (const row of rows) days.set(row.day, (days.get(row.day) ?? 0) + metricOfRow(row, metric, includeCache));
  let best = null;
  for (const [day, value] of days) if (value > (best?.value ?? 0)) best = { day, value };
  return best;
}

/** The steps of a period: hours of a day, else days, weeks or months, so that each keeps some width. */
function stepsOf(rows, { period, today, weekStartsOn = 0, maxDays = 45, maxWeeks = 60 }) {
  if (period === "day") {
    return { unit: "hour", indexOf: null, bars: Array.from({ length: 24 }, (_, hour) => ({ start: String(hour).padStart(2, "0"), end: null })) };
  }
  const first = periodStart(period, today) ?? rows.reduce((min, row) => (row.day < min ? row.day : min), today);
  const days = daysBetween(first, today) + 1;
  const unit = days <= maxDays ? "day" : days <= maxWeeks * 7 ? "week" : "month";
  const startOf = { day: (day) => day, week: (day) => startOfWeek(day, weekStartsOn), month: (day) => `${day.slice(0, 7)}-01` }[unit];
  const index = new Map();
  const bars = [];
  for (let day = first; day <= today; day = addDays(day, 1)) {
    const key = startOf(day);
    if (!index.has(key)) {
      index.set(key, bars.length);
      bars.push({ start: day, end: day });
    }
    bars[index.get(key)].end = day;
  }
  return { unit, bars, indexOf: (day) => (day < first ? undefined : index.get(startOf(day))) };
}

/**
 * A metric over a period, split by `keyOf`: the `limit` largest groups, and
 * the rest as "Other". `lines` has every group's values, step by step.
 */
export function stackOf(rows, options) {
  const { metric, includeCache = true, keyOf = () => "", nameOf = (key) => key, limit = STACK_LIMIT } = options;
  const { unit, bars, indexOf } = stepsOf(rows, options);
  const lines = new Map();
  const names = new Map();
  const add = (row, at, value) => {
    if (at === undefined || !(value > 0)) return;
    const key = keyOf(row);
    if (!lines.has(key)) {
      lines.set(key, new Array(bars.length).fill(0));
      names.set(key, nameOf(key));
    }
    lines.get(key)[at] += value;
  };
  for (const row of rows) {
    if (row.day > options.today) continue;
    if (unit !== "hour") add(row, indexOf(row.day), metricOfRow(row, metric, includeCache));
    else if (row.hourly) for (const [hour, slot] of Object.entries(row.hourly)) add(row, Number(hour), metricOfSlot(slot, row, metric, includeCache));
    // Imported usage has no hours; its last request may have.
    else if (row.lastMs) add(row, Number(clockAt(row.lastMs).slice(0, 2)), metricOfRow(row, metric, includeCache));
  }
  const totals = [...lines].map(([key, values]) => ({ key, name: names.get(key), values, total: values.reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
  // One group left over needs no "Other" to stand for it.
  const cut = totals.length === limit + 1 ? limit + 1 : limit;
  const items = totals.slice(0, cut);
  const rest = totals.slice(cut);
  if (rest.length) {
    items.push({ key: OTHER, name: OTHER, values: bars.map((_, i) => rest.reduce((sum, item) => sum + item.values[i], 0)), total: rest.reduce((sum, item) => sum + item.total, 0) });
  }
  const total = totals.reduce((sum, item) => sum + item.total, 0);
  const filled = bars.map((bar, i) => ({ ...bar, value: totals.reduce((sum, item) => sum + item.values[i], 0) }));
  return {
    unit, bars: filled, total, lines,
    items: items.map((item) => ({ ...item, share: total > 0 ? item.total / total : 0 })),
    top: Math.max(0, ...filled.map((bar) => bar.value)),
  };
}

/** The past year in days, in columns of a week; `null` pads the first and last. */
export function heatmapOf(rows, { today, metric, includeCache = true, weekStartsOn = 0, mode = "daily" }) {
  const first = addDays(today, 1 - HEAT_DAYS);
  const byDay = new Map();
  let sum = 0; // of everything before the first day
  for (const row of rows) {
    if (row.day > today) continue;
    const value = metricOfRow(row, metric, includeCache);
    if (row.day < first) sum += value;
    else byDay.set(row.day, (byDay.get(row.day) ?? 0) + value);
  }
  const weeks = [];
  for (let start = startOfWeek(first, weekStartsOn); start <= today; start = addDays(start, 7)) {
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
    const week = days.reduce((total, day) => total + (byDay.get(day) ?? 0), 0);
    weeks.push(days.map((day) => {
      if (day < first || day > today) return null;
      const daily = byDay.get(day) ?? 0;
      sum += daily;
      return { day, start, value: { daily, weekly: week, cumulative: sum }[mode] };
    }));
  }
  const cells = weeks.flat().filter(Boolean);
  const top = cells.reduce((max, cell) => Math.max(max, cell.value), 0);
  for (const cell of cells) cell.level = intensityLevel(cell.value, top);
  const months = [];
  weeks.forEach((week, index) => {
    const { day } = week.find(Boolean);
    if (months.at(-1)?.day.slice(0, 7) !== day.slice(0, 7)) months.push({ week: index, day });
  });
  return {
    weeks,
    // A month with under three weeks to itself has no room for its name.
    months: months.filter((m, i) => (months[i + 1]?.week ?? weeks.length) - m.week >= 3),
    total: [...byDay.values()].reduce((a, b) => a + b, 0),
  };
}

/** A set of rows in one glance: its tokens, and the model and agent used most. */
export const glanceOf = (rows, includeCache = true) => ({
  summary: summarize(rows, includeCache),
  model: groupRows(rows, "model", "tokens", includeCache)[0] ?? null,
  agent: topAgentId(rows, includeCache),
});

/** The rows a page draws, as its filters and period leave them. */
function scopeOf(data, { period, metric, filters, page }, today) {
  const includeCache = data.config.includeCache !== false;
  const own = Object.fromEntries(Object.entries(filters).filter(([field]) => PAGE_FILTERS[page].includes(field)));
  const matching = filterRows(data.rows, own);
  const before = previousRange(period, today);
  return {
    filters: own, period, today, includeCache, matching,
    weekStartsOn: data.config.weekStartsOn === 1 ? 1 : 0,
    metric: page === "models" && metric === "active" ? "tokens" : metric, // models have no working time
    rows: within(matching, periodStart(period, today), today),
    previous: before && within(matching, before.start, before.end),
  };
}

const PAGES = {
  overview(scope, { heatMode, day }) {
    const { rows, matching, previous, metric, includeCache, today } = scope;
    const valueOf = (some) => some.reduce((sum, row) => sum + metricOfRow(row, metric, includeCache), 0);
    const value = valueOf(rows);
    return {
      summary: summarize(rows, includeCache),
      value,
      change: previous && compareChange(value, valueOf(previous)),
      peak: peakOf(rows, metric, includeCache),
      streak: streakStats(matching, { today, includeCache }),
      heatmap: heatmapOf(matching, { ...scope, mode: heatMode }),
      // Models have no working time of their own; agents do.
      seriesField: metric === "active" ? "agent" : "model",
      series: stackOf(rows, { ...scope, keyOf: KEY_OF[metric === "active" ? "agent" : "model"], limit: 5 }),
      day: { day: day ?? today, ...glanceOf(matching.filter((row) => row.day === (day ?? today)), includeCache) },
      groups: Object.fromEntries(["model", "agent", "project", "device"].map((field) => [field, groupRows(rows, field, metric, includeCache)])),
    };
  },

  models(scope, { limit }) {
    const { rows, previous, metric, includeCache } = scope;
    const { entries, timing, totalSessions } = leaderboard(rows, previous, { metric, includeCache, limit: 0 });
    const byModel = new Map();
    for (const row of rows) {
      // The ranking has a name of its own for a missing one.
      const key = KEY_OF.model(row).toLowerCase() === "unknown" ? "Unknown model" : row.model;
      if (!byModel.has(key)) byModel.set(key, []);
      byModel.get(key).push(row);
    }
    return {
      timing, totalSessions,
      series: stackOf(rows, { ...scope, keyOf: KEY_OF.model, limit }),
      models: entries.map((entry) => {
        const { input, output, cacheRead, cacheWrite } = summarize(byModel.get(entry.name) ?? []);
        return {
          ...entry, input, output, cacheRead, cacheWrite,
          key: entry.name === "Unknown model" ? "unknown" : entry.name,
          perMillion: entry.tokens > 0 ? entry.cost / (entry.tokens / 1e6) : null,
        };
      }),
    };
  },

  agents(scope, { agent }) {
    const { rows, metric, includeCache } = scope;
    const { list, totalValue } = agentList(rows, includeCache, metric);
    const chosen = list.find((a) => a.id === agent) ?? list[0];
    const own = chosen ? rows.filter((row) => KEY_OF.agent(row) === chosen.id) : [];
    return {
      list, total: totalValue,
      series: stackOf(rows, { ...scope, keyOf: KEY_OF.agent, limit: 6 }),
      detail: chosen && {
        ...agentDetail(own, chosen.id, includeCache, { metric }),
        series: stackOf(own, { ...scope, keyOf: KEY_OF.model, limit: 6 }),
      },
    };
  },

  projects(scope, { project }) {
    const { metric, includeCache } = scope;
    const rows = scope.rows.filter((row) => !isRollupSession(row.session)); // daily totals name no project
    const { list, attributedTotal, unknownTokens } = projectList(rows, includeCache, metric);
    const chosen = list.find((p) => p.key === project) ?? list[0];
    const own = chosen ? rows.filter((row) => KEY_OF.project(row) === chosen.key) : [];
    const names = new Map(list.map((p) => [p.key, p.name]));
    return {
      list, unknownTokens, total: attributedTotal,
      series: stackOf(rows.filter((row) => names.has(KEY_OF.project(row))), { ...scope, keyOf: KEY_OF.project, nameOf: (key) => names.get(key), limit: 8 }),
      detail: chosen && {
        ...projectDetail(own, chosen.key, includeCache, { metric }),
        name: chosen.name,
        series: stackOf(own, { ...scope, keyOf: KEY_OF.agent, limit: 6 }),
      },
    };
  },
};

/** Everything a page draws. `state` is the window's: its period, metric, filters and what is chosen. */
export function derivePage(data, state, today) {
  const scope = scopeOf(data, { period: "month", metric: "tokens", filters: {}, ...state }, today);
  return { ...scope, empty: scope.rows.length === 0, ...PAGES[state.page](scope, state) };
}

/**
 * Which projects have a colour of their own: the largest of the period,
 * whatever the filters, so that filtering never repaints the ones left.
 */
export function colouredProjects(data, period, today) {
  const rows = within(data.rows, periodStart(period, today), today).filter((row) => KEY_OF.project(row) !== NO_PROJECT);
  return groupRows(rows, "project", "tokens").slice(0, PROJECT_HUES).map((group) => group.key);
}

/** A filter whose value is no longer in the data would leave a page empty for good. */
export const keptFilters = (rows, filters) =>
  Object.fromEntries(Object.entries(filters).filter(([field, key]) => rows.some((row) => KEY_OF[field](row) === key)));

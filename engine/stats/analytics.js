// Pure analytics for Insights. No host imports: this file runs under Node too.
// Local calendar dates are used everywhere; no UTC day arithmetic.

export const PERIODS = ["day", "week", "month", "all"];
export const MODEL_METRICS = ["tokens", "requests", "cost"];
// Machine filter value for rows from this computer. Remote machine names never
// contain "/", so this cannot collide with one.
export const THIS_COMPUTER = "/this-computer";

export const DEFAULT_SOURCES = [
  {
    id: "pi",
    label: "Pi",
    adapter: "pi",
    enabled: true,
    roots: ["~/.pi/agent/sessions"],
  },
  {
    id: "codex",
    label: "Codex",
    adapter: "codex",
    enabled: true,
    roots: ["~/.codex/sessions", "~/.codex/archived_sessions"],
  },
  {
    id: "opencode",
    label: "OpenCode",
    adapter: "opencode",
    enabled: true,
    roots: ["~/.local/share/opencode"],
  },
  {
    id: "claude",
    label: "Claude Code",
    adapter: "claude",
    enabled: true,
    roots: ["~/.claude/projects"],
  },
  {
    id: "antigravity",
    label: "Antigravity",
    adapter: "antigravity",
    enabled: true,
    roots: [
      "~/.gemini/antigravity-cli/conversations",
      "~/.gemini/antigravity-cli/brain",
      "~/.gemini/antigravity/conversations",
      "~/.gemini/antigravity/brain",
    ],
  },
];
export const PALETTES = ["blue", "green", "purple"];
export const DEFAULT_REFRESH_SECONDS = 60;
export const MIN_REFRESH_SECONDS = 30;
export const MAX_REFRESH_SECONDS = 3600;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKDAYS_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function pad2(value) {
  return String(value).padStart(2, "0");
}

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** A local calendar day key, `YYYY-MM-DD`. */
export function dayKey(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function isDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ""));
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 12);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

/** Parses a day key at local noon, so DST transitions never move the date. */
export function parseDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ""));
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 12);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

// The statistics time zone. Node helpers run with TZ set to it (see
// ledger/time-zone.mjs), so plain local time is already right there. The
// mod's QuickJS runtime has no Intl and the exported page runs in the
// reader's zone; both get the zone's offset table instead:
// [[fromMs, offsetMinutes], ...], ascending.
let zoneTable = null;

const validZoneEntry = (entry) => Array.isArray(entry) && entry.length === 2
  && Number.isFinite(entry[0]) && Number.isInteger(entry[1]) && Math.abs(entry[1]) <= 18 * 60;

export function setZoneTable(table) {
  if (table === zoneTable) return;
  zoneTable = Array.isArray(table) && table.length > 0 && table.every(validZoneEntry) ? table : null;
}

/** Minutes east of UTC in the statistics time zone at `ms`. */
export function zoneOffsetMinutes(ms) {
  if (!zoneTable) return -new Date(ms).getTimezoneOffset();
  let lo = 0;
  let hi = zoneTable.length - 1;
  if (ms < zoneTable[0][0]) return zoneTable[0][1];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (zoneTable[mid][0] <= ms) lo = mid;
    else hi = mid - 1;
  }
  return zoneTable[lo][1];
}

/** The wall clock at `ms` in the statistics time zone. */
export function zonedParts(value) {
  const ms = value instanceof Date ? value.getTime() : Number(value);
  const d = new Date(ms + zoneOffsetMinutes(ms) * 60 * 1000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hours: d.getUTCHours(),
    minutes: d.getUTCMinutes(),
    weekday: d.getUTCDay(),
  };
}

/** The statistics-zone day key of an instant. */
export function dayKeyAt(value) {
  const p = zonedParts(value);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/** `HH:MM` of an instant in the statistics time zone. */
export function clockAt(value) {
  const p = zonedParts(value);
  return `${pad2(p.hours)}:${pad2(p.minutes)}`;
}

/** The instant the statistics-zone day holding `ms` began. */
export function startOfZonedDayMs(ms) {
  const p = zonedParts(ms);
  const wallMidnight = Date.UTC(p.year, p.month - 1, p.day);
  let start = wallMidnight - zoneOffsetMinutes(wallMidnight) * 60 * 1000;
  // Across a DST change the offset at midnight differs from the guess.
  start = wallMidnight - zoneOffsetMinutes(start) * 60 * 1000;
  return start;
}

export function todayKey(now = new Date()) {
  return dayKeyAt(now.getTime());
}

export function addDays(day, count) {
  const date = parseDay(day);
  if (!date) return null;
  date.setDate(date.getDate() + Number(count || 0));
  return dayKey(date);
}

export function startOfWeek(day, weekStartsOn = 0) {
  const date = parseDay(day);
  if (!date) return null;
  const start = weekStartsOn === 1 ? 1 : 0;
  const offset = (date.getDay() - start + 7) % 7;
  return addDays(day, -offset);
}

export function weekdayLabels(weekStartsOn = 0, lang = "en") {
  const names = lang === "zh"
    ? (weekStartsOn === 1
      ? ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
      : WEEKDAYS_ZH)
    : (weekStartsOn === 1
      ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
      : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
  return names.map((name, index) => (index % 2 === 0 ? name : ""));
}

export function monthLabel(day, lang = "en") {
  const date = parseDay(day);
  if (!date) return "";
  return lang === "zh" ? `${date.getMonth() + 1}月` : MONTHS[date.getMonth()];
}

export function dayLabel(day, options = {}) {
  const date = parseDay(day);
  if (!date) return String(day ?? "");
  if (options.lang === "zh") {
    const base = options.year === false
      ? `${date.getMonth() + 1}月${date.getDate()}日`
      : `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
    return options.weekday ? `${base} ${WEEKDAYS_ZH[date.getDay()]}` : base;
  }
  const weekday = options.weekday ? `${options.longWeekday ? WEEKDAYS_LONG[date.getDay()] : WEEKDAYS[date.getDay()]}, ` : "";
  const year = options.year === false ? "" : `, ${date.getFullYear()}`;
  return `${weekday}${MONTHS[date.getMonth()]} ${date.getDate()}${year}`;
}

export function formatTimestamp(iso, options = {}) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const today = isDay(options.today) ? options.today : todayKey();
  const key = dayKeyAt(date);
  const time = clockAt(date);
  const p = zonedParts(date);
  if (options.lang === "zh") {
    if (key === today) return `今天 ${time}`;
    if (key === addDays(today, -1)) return `昨天 ${time}`;
    return `${p.month}月${p.day}日 ${time}`;
  }
  if (key === today) return `Today ${time}`;
  if (key === addDays(today, -1)) return `Yesterday ${time}`;
  return `${MONTHS[p.month - 1]} ${p.day}, ${time}`;
}

export function formatInt(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "0";
  const rounded = Math.round(number);
  const sign = rounded < 0 ? "-" : "";
  const digits = String(Math.abs(rounded));
  let output = "";
  for (let index = 0; index < digits.length; index += 1) {
    if (index > 0 && (digits.length - index) % 3 === 0) output += ",";
    output += digits[index];
  }
  return sign + output;
}

/**
 * Compact number formatting for dashboard values; exact values stay in tooltips.
 * English uses K/M/B/T; Chinese uses 万 (10^4), 亿 (10^8), and 万亿 (10^12).
 */
export function formatCompact(value, lang = "en") {
  const number = Number(value);
  if (!Number.isFinite(number)) return "0";
  const sign = number < 0 ? "-" : "";
  const absolute = Math.abs(number);
  const units = lang === "zh"
    ? [[1e12, "万亿", 1e12 - 5e7], [1e8, "亿", 1e8 - 5e3], [1e4, "万", 1e4 - 0.5]]
    : [[1e12, "T", 1e12 * 0.9995], [1e9, "B", 1e9 * 0.9995], [1e6, "M", 1e6 * 0.9995], [1e3, "K", 1e3 * 0.9995]];
  for (const [divisor, suffix, threshold] of units) {
    if (absolute >= threshold) {
      const scaled = absolute / divisor;
      const decimals = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
      let text = scaled.toFixed(decimals);
      const dot = text.indexOf(".");
      if (dot >= 0) {
        let end = text.length;
        while (end > dot + 1 && text.charCodeAt(end - 1) === 48) end -= 1;
        if (end === dot + 1) end = dot;
        text = text.slice(0, end);
      }
      return `${sign}${text}${suffix}`;
    }
  }
  return sign + formatInt(absolute);
}

export function formatCost(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return "$0.00";
  if (number < 0.01) {
    const text = number.toFixed(4).replace(/0+$/, "");
    return `$${text.endsWith(".") ? `${text}00` : text}`;
  }
  const fixed = number.toFixed(2);
  const [whole, frac] = fixed.split(".");
  return `$${formatInt(Number(whole))}.${frac}`;
}

export function formatCostCompact(value, lang = "en") {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return "$0";
  if (lang === "zh") {
    if (number >= 9999.5) return `$${formatCompact(number, "zh")}`;
  } else if (number >= 999.5) {
    return `$${formatCompact(number, "en")}`;
  }
  if (number >= 100) return `$${Math.round(number)}`;
  if (number >= 10) return `$${number.toFixed(1).replace(/\.0$/, "")}`;
  if (number >= 0.01) return `$${number.toFixed(2).replace(/\.?0+$/, "")}`;
  const text = number.toFixed(4).replace(/\.?0+$/, "");
  return text === "0" ? "$0" : `$${text}`;
}

export function formatPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  const rounded = round1(number);
  if (rounded === 0) return "0%";
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(1)}%`;
}

export function formatDuration(ms, lang = "en") {
  const value = finite(ms);
  // A reported 0 means the harness did not expose a task duration.
  if (value <= 0) return "—";
  if (lang === "zh") {
    if (value < 1000) return "<1秒";
    const seconds = Math.round(value / 1000);
    if (seconds < 60) return `${seconds}秒`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}分`;
    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    if (hours < 24) return remainder ? `${hours}时${remainder}分` : `${hours}时`;
    const days = Math.floor(hours / 24);
    const remainingHours = hours % 24;
    return remainingHours ? `${days}天${remainingHours}时` : `${days}天`;
  }
  if (value < 1000) return "<1s";
  const seconds = Math.round(value / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (hours < 24) return remainder ? `${hours}H ${remainder}m` : `${hours}H`;
  const days = Math.floor(hours / 24);
  const remainingHours = hours % 24;
  return remainingHours ? `${days}D ${remainingHours}H` : `${days}D`;
}

export function formatLatencyMs(ms) {
  const value = finite(ms);
  if (value <= 0) return "—";
  if (value < 1000) return `${Math.round(value)}ms`;
  if (value < 10_000) return `${(value / 1000).toFixed(1)}s`;
  if (value < 60_000) return `${Math.round(value / 1000)}s`;
  const mins = Math.floor(value / 60_000);
  const secs = Math.round((value % 60_000) / 1000);
  return secs > 0 ? `${mins}m${secs}s` : `${mins}m`;
}

export function formatTps(tps, { estimated = false, short = false } = {}) {
  const value = finite(tps);
  if (value <= 0) return "—";
  const num = value >= 100 ? String(Math.round(value)) : String(round1(value));
  const prefix = estimated ? "~" : "";
  return `${prefix}${num} ${short ? "t/s" : "tok/s"}`;
}

function createTimingAcc() {
  return {
    ttftSum: 0,
    ttftCount: 0,
    ttftBins: new Map(),
    latencySum: 0,
    latencyCount: 0,
    speedOut: 0,
    speedGenMs: 0,
    speedCount: 0,
    estSpeedOut: 0,
    estSpeedMs: 0,
    estSpeedCount: 0,
  };
}

function addTiming(acc, timing) {
  if (!timing || typeof timing !== "object") return;
  acc.ttftSum += finite(timing.ttftSum);
  acc.ttftCount += finite(timing.ttftCount);
  acc.latencySum += finite(timing.latencySum);
  acc.latencyCount += finite(timing.latencyCount);
  acc.speedOut += finite(timing.speedOut);
  acc.speedGenMs += finite(timing.speedGenMs);
  acc.speedCount += finite(timing.speedCount);
  acc.estSpeedOut += finite(timing.estSpeedOut);
  acc.estSpeedMs += finite(timing.estSpeedMs);
  acc.estSpeedCount += finite(timing.estSpeedCount);
  if (timing.ttftBins && typeof timing.ttftBins === "object") {
    for (const [binKey, count] of Object.entries(timing.ttftBins)) {
      const ms = Number(binKey);
      const n = finite(count);
      if (ms > 0 && n > 0) acc.ttftBins.set(ms, (acc.ttftBins.get(ms) ?? 0) + n);
    }
  }
}

function quantileFromBins(binsMap, total, q) {
  if (!(total > 0) || binsMap.size === 0) return null;
  const entries = [...binsMap.entries()].sort((a, b) => a[0] - b[0]);
  const target = Math.max(1, Math.ceil(total * q));
  let seen = 0;
  for (const [ms, count] of entries) {
    seen += count;
    if (seen >= target) return ms;
  }
  return entries[entries.length - 1][0];
}

export function finalizeTiming(acc) {
  if (!acc) return null;
  const hasTtft = acc.ttftCount > 0;
  const hasLat = acc.latencyCount > 0;
  const hasExactTps = acc.speedGenMs > 0 && acc.speedOut > 0;
  const hasEstTps = !hasExactTps && acc.estSpeedMs > 0 && acc.estSpeedOut > 0;
  if (!hasTtft && !hasLat && !hasExactTps && !hasEstTps) return null;
  const ttftAvgMs = hasTtft ? Math.round(acc.ttftSum / acc.ttftCount) : null;
  const ttftP50Ms = hasTtft ? (quantileFromBins(acc.ttftBins, acc.ttftCount, 0.5) ?? ttftAvgMs) : null;
  const ttftP95Ms = hasTtft ? (quantileFromBins(acc.ttftBins, acc.ttftCount, 0.95) ?? ttftAvgMs) : null;
  const tokensPerSec = hasExactTps
    ? round1(acc.speedOut / (acc.speedGenMs / 1000))
    : hasEstTps
      ? round1(acc.estSpeedOut / (acc.estSpeedMs / 1000))
      : null;
  return {
    ttftP50Ms,
    ttftP95Ms,
    ttftAvgMs,
    ttftSamples: acc.ttftCount,
    avgLatencyMs: hasLat ? Math.round(acc.latencySum / acc.latencyCount) : null,
    latencySamples: acc.latencyCount,
    tokensPerSec,
    tpsEstimated: hasEstTps,
    tpsSamples: hasExactTps ? acc.speedCount : (hasEstTps ? acc.estSpeedCount : 0),
    tpsOutTokens: hasExactTps ? acc.speedOut : (hasEstTps ? acc.estSpeedOut : 0),
    tpsDurationMs: hasExactTps ? acc.speedGenMs : (hasEstTps ? acc.estSpeedMs : 0),
  };
}

export function projectName(path) {
  const text = String(path ?? "").replace(/[\\/]+$/, "");
  if (!text) return "Unknown project";
  const parts = text.split(/[\\/]/);
  return parts[parts.length - 1] || text;
}

export function clampRefreshSeconds(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_REFRESH_SECONDS;
  return clamp(Math.round(number), MIN_REFRESH_SECONDS, MAX_REFRESH_SECONDS);
}

export function normalizeConfig(config) {
  const source = config && typeof config === "object" && !Array.isArray(config) ? config : {};
  const profile = source.profile && typeof source.profile === "object" ? source.profile : {};
  return {
    ...source,
    profile: {
      name: typeof profile.name === "string" ? profile.name : "",
      handle: typeof profile.handle === "string" ? profile.handle : "",
      avatar: typeof profile.avatar === "string" ? profile.avatar : "",
    },
    palette: PALETTES.includes(source.palette) ? source.palette : "blue",
    includeCache: source.includeCache !== false,
    weekStartsOn: source.weekStartsOn === 1 ? 1 : 0,
    refreshSeconds: clampRefreshSeconds(source.refreshSeconds),
    sources: Array.isArray(source.sources)
      ? source.sources
      : DEFAULT_SOURCES.map((item) => ({ ...item, roots: [...item.roots] })),
  };
}

export function normalizeTokens(tokens) {
  const value = tokens && typeof tokens === "object" ? tokens : {};
  const hasParts = ["input", "output", "cacheRead", "cacheWrite"].some((key) => Object.prototype.hasOwnProperty.call(value, key));
  const input = finite(value.input);
  const output = finite(value.output);
  const cacheRead = finite(value.cacheRead);
  const cacheWrite = finite(value.cacheWrite);
  const reasoning = finite(value.reasoning);
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    reasoning,
    total: hasParts ? input + output + cacheRead + cacheWrite : finite(value.total),
    hasParts,
  };
}

/** input + output (+ cache when included). Reasoning is already inside output. */
export function tokenTotal(tokens, includeCache = true) {
  const value = normalizeTokens(tokens);
  if (!value.hasParts) return value.total;
  return value.input + value.output + (includeCache ? value.cacheRead + value.cacheWrite : 0);
}

export function rowTokenTotal(rowOrTokens, includeCache = true) {
  if (rowOrTokens && typeof rowOrTokens === "object" && rowOrTokens.tokens) return tokenTotal(rowOrTokens.tokens, includeCache);
  return tokenTotal(rowOrTokens, includeCache);
}

export function rowMetricValue(row, metric = "tokens", includeCache = true) {
  if (metric === "requests") return finite(row?.messages);
  if (metric === "cost") return finite(row?.cost);
  return rowTokenTotal(row, includeCache);
}

export function sumTokens(rows, includeCache = true) {
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let reasoning = 0;
  let total = 0;
  let messages = 0;
  let cost = 0;
  let activeMs = 0;
  let longestTaskMs = 0;
  const sessions = new Set();
  const days = new Set();
  const timingAcc = createTimingAcc();
  for (const row of rows ?? []) {
    const tokens = normalizeTokens(row?.tokens);
    input += tokens.input;
    output += tokens.output;
    cacheRead += tokens.cacheRead;
    cacheWrite += tokens.cacheWrite;
    reasoning += tokens.reasoning;
    total += tokens.hasParts
      ? tokens.input + tokens.output + (includeCache ? tokens.cacheRead + tokens.cacheWrite : 0)
      : tokens.total;
    messages += finite(row?.messages);
    cost += finite(row?.cost);
    activeMs += finite(row?.activeMs);
    longestTaskMs = Math.max(longestTaskMs, finite(row?.longestTaskMs));
    if (row?.timing) addTiming(timingAcc, row.timing);
    if (row?.session) sessions.add(row.session);
    if (isDay(row?.day)) days.add(row.day);
  }
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    reasoning,
    total,
    messages,
    cost,
    activeMs,
    longestTaskMs,
    sessions: sessions.size,
    days: days.size,
    timing: finalizeTiming(timingAcc),
  };
}

function cleanFilter(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text || text === "*" || text.toLowerCase() === "all") return null;
  return text;
}

function compileFilters(filters = {}) {
  return {
    source: cleanFilter(filters.source ?? filters.harness),
    provider: cleanFilter(filters.provider),
    model: cleanFilter(filters.model),
    project: cleanFilter(filters.project),
  };
}

function matchesCompiled(row, filters) {
  if (!row) return false;
  if (filters.source && row.harness !== filters.source) return false;
  if (filters.provider && row.provider !== filters.provider) return false;
  if (filters.model && row.model !== filters.model) return false;
  if (filters.project && row.project !== filters.project) return false;
  return true;
}

export function filterRows(rows, filters = {}) {
  const compiled = compileFilters(filters);
  return (rows ?? []).filter((row) => matchesCompiled(row, compiled));
}

export function periodRange(period = "all", options = {}) {
  const today = isDay(options.today) ? options.today : todayKey();
  const weekStartsOn = options.weekStartsOn === 1 ? 1 : 0;
  const currentYear = Number(today.slice(0, 4));
  const selectedYear = Number.isInteger(options.year) ? options.year : currentYear;

  if (period === "day") {
    return {
      period: "day",
      start: today,
      end: today,
      previous: { start: addDays(today, -1), end: addDays(today, -1) },
      label: "Today",
    };
  }

  if (period === "week") {
    const start = addDays(today, -6);
    return {
      period: "week",
      start,
      end: today,
      previous: { start: addDays(today, -13), end: addDays(today, -7) },
      label: "Last 7 days",
    };
  }

  if (period === "month") {
    const start = addDays(today, -29);
    return {
      period: "month",
      start,
      end: today,
      previous: { start: addDays(today, -59), end: addDays(today, -30) },
      label: "Last 30 days",
    };
  }

  return { period: "all", start: null, end: today, previous: null, label: "All time" };
}

export function rangeContains(day, range) {
  if (!isDay(day) || !range) return false;
  if (range.start && day < range.start) return false;
  if (range.end && day > range.end) return false;
  return true;
}

export function filterRowsByRange(rows, range) {
  if (!range) return [...(rows ?? [])];
  return (rows ?? []).filter((row) => rangeContains(row?.day, range));
}

export function activityDays(rows, includeCache = true) {
  const days = new Set();
  for (const row of rows ?? []) {
    if (!isDay(row?.day)) continue;
    const tokens = rowTokenTotal(row, includeCache);
    if (tokens > 0 || finite(row?.messages) > 0 || finite(row?.longestTaskMs) > 0) days.add(row.day);
  }
  return [...days].sort();
}

export function streakStats(rows, options = {}) {
  const today = isDay(options.today) ? options.today : todayKey();
  const includeCache = options.includeCache !== false;
  const days = activityDays(rows, includeCache).filter((day) => day <= today);
  let longest = 0;
  let run = 0;
  let lastRun = 0;
  let previous = null;
  for (const day of days) {
    run = previous && addDays(previous, 1) === day ? run + 1 : 1;
    if (run > longest) longest = run;
    lastRun = run;
    previous = day;
  }
  let current = 0;
  if (days.length) {
    const last = days[days.length - 1];
    // Grace: a streak that ended yesterday is still the current streak today.
    if (last === today || last === addDays(today, -1)) current = lastRun;
  }
  return { current, longest, activeDays: days.length, lastActive: previous };
}

export function peakDay(rows, includeCache = true) {
  const totals = new Map();
  const sessions = new Map();
  for (const row of rows ?? []) {
    if (!isDay(row?.day)) continue;
    totals.set(row.day, (totals.get(row.day) ?? 0) + rowTokenTotal(row, includeCache));
    if (!row?.session) continue;
    let set = sessions.get(row.day);
    if (!set) {
      set = new Set();
      sessions.set(row.day, set);
    }
    set.add(row.session);
  }
  let best = { day: null, tokens: 0, sessions: 0 };
  for (const day of [...totals.keys()].sort()) {
    const tokens = totals.get(day) ?? 0;
    if (tokens > best.tokens) best = { day, tokens, sessions: sessions.get(day)?.size ?? 0 };
  }
  return best.tokens > 0 ? best : { day: null, tokens: 0, sessions: 0 };
}

/** Percent change with explicit New / zero-safe / no-previous states. */
export function compareChange(current, previous, hasPrevious = true) {
  const now = finite(current);
  const before = finite(previous);
  if (!hasPrevious) return { kind: "none", direction: "none", pct: null, label: "—" };
  if (before === 0) {
    if (now === 0) return { kind: "flat", direction: "flat", pct: 0, label: "0%" };
    return { kind: "new", direction: "up", pct: null, label: "New" };
  }
  const pct = round1(((now - before) / before) * 100);
  if (pct === 0) return { kind: "flat", direction: "flat", pct: 0, label: "0%" };
  return {
    kind: pct > 0 ? "up" : "down",
    direction: pct > 0 ? "up" : "down",
    pct,
    label: formatPercent(pct),
  };
}

function displayName(value, kind) {
  const text = value === null || value === undefined || value === "" ? "unknown" : String(value);
  if (text.toLowerCase() === "unknown") return kind === "provider" ? "Unknown provider" : "Unknown model";
  return text;
}

function topKey(map) {
  let best = null;
  for (const [key, value] of map.entries()) {
    if (!best || value > best[1] || (value === best[1] && key.localeCompare(best[0]) < 0)) best = [key, value];
  }
  return best ? best[0] : "Unknown";
}

/** The agent (row harness) with the most tokens among rows, or null. */
export function topAgentId(rows, includeCache = true) {
  const totals = new Map();
  for (const row of rows ?? []) {
    if (!row?.harness) continue;
    totals.set(row.harness, (totals.get(row.harness) ?? 0) + rowTokenTotal(row, includeCache));
  }
  let best = null;
  let bestValue = 0;
  for (const [id, value] of totals) {
    if (value > bestValue) {
      best = id;
      bestValue = value;
    }
  }
  return best;
}

export function leaderboard(rows, previousRows, options = {}) {
  const groupBy = options.groupBy === "provider" ? "provider" : "model";
  const metric = MODEL_METRICS.includes(options.metric) ? options.metric : "tokens";
  const includeCache = options.includeCache !== false;
  const hasPrevious = Array.isArray(previousRows);
  const groups = new Map();
  const allSessions = new Set();
  const totalTimingAcc = createTimingAcc();

  for (const row of rows ?? []) {
    const name = displayName(row?.[groupBy], groupBy);
    let group = groups.get(name);
    if (!group) {
      group = { name, tokens: 0, cost: 0, rows: 0, messages: 0, longestTaskMs: 0, input: 0, cacheRead: 0, timingAcc: createTimingAcc(), sessions: new Set(), providers: new Map(), models: new Map(), agents: new Map() };
      groups.set(name, group);
    }
    const tokens = rowTokenTotal(row, includeCache);
    const value = rowMetricValue(row, metric, includeCache);
    group.tokens += tokens;
    group.cost += finite(row?.cost);
    group.rows += 1;
    group.messages += finite(row?.messages);
    group.longestTaskMs = Math.max(group.longestTaskMs, finite(row?.longestTaskMs));
    group.input += finite(row?.tokens?.input);
    group.cacheRead += finite(row?.tokens?.cacheRead);
    if (row?.timing) {
      addTiming(group.timingAcc, row.timing);
      addTiming(totalTimingAcc, row.timing);
    }
    if (row?.harness) group.agents.set(row.harness, (group.agents.get(row.harness) ?? 0) + value);
    if (row?.session) {
      group.sessions.add(row.session);
      allSessions.add(row.session);
    }
    if (groupBy === "model") {
      const provider = displayName(row?.provider, "provider");
      group.providers.set(provider, (group.providers.get(provider) ?? 0) + value);
    } else {
      const model = displayName(row?.model, "model");
      group.models.set(model, (group.models.get(model) ?? 0) + value);
    }
  }

  const previousTotals = new Map();
  if (hasPrevious) {
    for (const row of previousRows) {
      const name = displayName(row?.[groupBy], groupBy);
      previousTotals.set(name, (previousTotals.get(name) ?? 0) + rowMetricValue(row, metric, includeCache));
    }
  }

  let totalTokens = 0;
  let totalRequests = 0;
  let totalCost = 0;
  for (const group of groups.values()) {
    totalTokens += group.tokens;
    totalRequests += group.messages;
    totalCost += group.cost;
  }
  const totalValue = metric === "requests" ? totalRequests : metric === "cost" ? totalCost : totalTokens;

  const entries = [...groups.values()].map((group) => {
    const value = metric === "requests" ? group.messages : metric === "cost" ? group.cost : group.tokens;
    const previous = hasPrevious ? (previousTotals.get(group.name) ?? 0) : null;
    const sublabel = groupBy === "model"
      ? (group.providers.size > 1 ? `${topKey(group.providers)} +${group.providers.size - 1}` : topKey(group.providers))
      : `${group.models.size} model${group.models.size === 1 ? "" : "s"}`;
    return {
      name: group.name,
      sublabel,
      provider: groupBy === "model" ? topKey(group.providers) : group.name,
      tokens: group.tokens,
      requests: group.messages,
      cost: group.cost,
      value,
      rows: group.rows,
      messages: group.messages,
      longestTaskMs: group.longestTaskMs,
      // Share of prompt tokens served from cache; null when nothing was read.
      cacheHitRate: group.input + group.cacheRead > 0 ? group.cacheRead / (group.input + group.cacheRead) : null,
      timing: finalizeTiming(group.timingAcc),
      agents: [...group.agents.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id),
      sessions: group.sessions.size,
      share: totalValue > 0 ? value / totalValue : 0,
      sharePct: totalValue > 0 ? (value / totalValue) * 100 : 0,
      previous,
      change: compareChange(value, previous ?? 0, hasPrevious),
    };
  });

  entries.sort((a, b) => b.value - a.value || b.tokens - a.tokens || a.name.localeCompare(b.name));
  entries.forEach((entry, index) => { entry.rank = index + 1; });

  const limit = options.limit === undefined ? 10 : Math.max(0, Math.floor(Number(options.limit) || 0));
  return {
    groupBy,
    metric,
    entries: limit > 0 ? entries.slice(0, limit) : entries,
    allEntries: entries,
    totalGroups: entries.length,
    totalTokens,
    totalRequests,
    totalCost,
    totalValue,
    totalSessions: allSessions.size,
    timing: finalizeTiming(totalTimingAcc),
    hasPrevious,
    limit,
  };
}

export function intensityLevel(value, maximum) {
  const amount = finite(value);
  const max = finite(maximum);
  if (amount <= 0 || max <= 0) return 0;
  const ratio = amount / max;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

// The window's state, and the words and colours its pages are drawn with.
import { agentColorMap, agentDisplayName, hexToOklch, modelColorMap, oklchToHex, projectColorMap, PROJECT_CHART_COLORS } from "../engine/shared/chart.js";
import { modelDisplayName } from "../engine/shared/i18n.js";
import { usageLogo } from "../engine/shared/logos.js";
import {
  clockAt, dayKeyAt, dayLabel, formatCompact, formatCost, formatCostCompact, formatDuration, formatInt, monthLabel, todayKey,
} from "../engine/stats/analytics.js";
import { NO_PROJECT, OTHER, THIS_COMPUTER, colouredProjects } from "./model.js";
import { translator } from "./words.js";

export const app = {
  ui: {
    page: "overview", period: "month", metric: "tokens", filters: {}, heatMode: "daily", day: null, agent: null, project: null, sort: "value", sessionsOf: {},
    plan: null, planTab: "current", week: null,
    panelTab: "quota", panelOpen: null, panelDevice: null, all: new Set(), busy: new Set(), note: null,
    sync: null, key: null, sure: null, folders: null, // forms being filled in on the settings page
  },
  data: null,
  error: null,
  syncError: null,
  agy: null, // the saved Antigravity accounts, once the settings asked for them
  shell: { platform: "", version: "", locale: null, autostart: null, live: true },
  logoUrl: (file) => `../engine/logos/${file}`,
  lang: "en",
  t: translator("en"),
  // main.js fills these in.
  render() {},
  job() {},
  shellCall() {},
};

export const t = (key, values) => app.t(key, values);
export const reason = (message) => (/^err[A-Z]/.test(message) ? t(message) : message);

export function setLanguage(wanted) {
  app.lang = wanted === "en" || wanted === "zh" ? wanted : /^zh/i.test(app.shell.locale ?? navigator.language) ? "zh" : "en";
  app.t = translator(app.lang);
  document.documentElement.lang = app.lang === "zh" ? "zh-CN" : "en";
}

/** Runs a job with `key` marked as busy. Its failure becomes the page's note. */
export async function run(key, work) {
  app.ui.busy.add(key);
  app.ui.note = null;
  app.render();
  try {
    return await work();
  } catch (error) {
    app.ui.note = { key, bad: true, text: reason(error.message) };
    return null;
  } finally {
    app.ui.busy.delete(key);
    app.render();
  }
}

// ---- Figures ----

export const compact = (n) => formatCompact(n, app.lang);
export const duration = (ms) => formatDuration(ms, app.lang);

/** A figure of a metric, short enough for a row or a chart. */
export function figure(value, metric) {
  if (metric === "cost") return formatCost(value);
  if (metric === "requests") return value < 100000 ? formatInt(value) : compact(value);
  if (metric === "active") return value > 0 ? duration(value) : "0";
  return compact(value);
}
export function axisFigure(value, metric) {
  if (value <= 0) return "0";
  if (metric === "cost") return formatCostCompact(value, app.lang);
  return metric === "active" ? duration(value) : compact(value);
}

/** The same with its unit, for a tooltip. */
export function amount(value, metric) {
  if (metric === "cost" || metric === "active") return figure(value, metric);
  return `${figure(value, metric)} ${t(metric === "requests" ? "requestUnit" : "tokenUnit")}`;
}

export function percent(share) {
  const value = share * 100;
  if (!(value > 0)) return "0%";
  if (value < 0.1) return "<0.1%";
  return value < 10 ? `${Number(value.toFixed(1))}%` : `${Math.round(value)}%`;
}

/** "3 projects", "1 project": `many` and `one` name the words. */
export const count = (n, many, one) => (n === 1 ? t(one) : t(many, { n: formatInt(n) }));

const now = () => (app.shell.live ? Date.now() : app.data.at);

export function ago(ms) {
  const minutes = Math.floor((now() - ms) / 60000);
  if (minutes < 1) return t("justNow");
  if (minutes < 60) return t("minutesAgo", { n: minutes });
  if (minutes < 1440) return t("hoursAgo", { n: Math.floor(minutes / 60) });
  return t("daysAgo", { n: Math.floor(minutes / 1440) });
}
export const until = (ms) => duration(Math.max(60000, ms - now()));
export const nowSeconds = () => Math.floor(now() / 1000);
export const today = () => (app.shell.live ? todayKey() : dayKeyAt(app.data.at));

export const dayName = (day, { weekday = false } = {}) => (day === today() ? t("day") : dayLabel(day, { year: day.slice(0, 4) !== today().slice(0, 4), weekday, lang: app.lang }));
export const stamp = (ms) => `${dayName(dayKeyAt(ms))} ${clockAt(ms)}`;
export function shortDate(ms) {
  const [, month, day] = dayKeyAt(ms).split("-").map(Number);
  return `${month}/${day}`;
}

/** A step of a chart in words. */
export function stepName(unit, bar) {
  if (unit === "hour") return `${bar.start}:00`;
  if (unit === "month") return `${monthLabel(bar.start, app.lang)} ${bar.start.slice(0, 4)}`;
  return bar.start === bar.end ? dayName(bar.start, { weekday: true }) : `${dayName(bar.start)} – ${dayName(bar.end)}`;
}
export function stepTick(unit, bar) {
  if (unit === "hour") return `${bar.start}:00`;
  return unit === "month" ? monthLabel(bar.start, app.lang) : dayLabel(bar.start, { year: false, lang: app.lang });
}

// ---- Names, logos and colours ----

export function nameOf(field, key, name) {
  if (key === OTHER) return t("other");
  if (field === "device") return key === THIS_COMPUTER ? t("thisComputer") : key;
  if (field === "project") return key === NO_PROJECT ? t("noProject") : name || key;
  if (key === "unknown") return t("unknown");
  if (field === "agent") return agentDisplayName(key, app.lang);
  return field === "model" ? modelDisplayName(key, app.lang) : key;
}

const AGENT_LOGOS = { claude: "anthropic.svg", codex: "openai.svg", antigravity: "googlegemini.svg", gemini: "googlegemini.svg", opencode: "opencode.svg" };

/** Where the logo of an agent or model is; projects and some agents have none. */
export function logoOf(field, key, provider) {
  const file = field === "agent" ? AGENT_LOGOS[key] : field === "model" ? usageLogo(key, provider) : null;
  return file ? app.logoUrl(file) : null;
}

const tones = new Map();
/**
 * One of Herdr's chart colours for both themes. They were picked for a dark
 * page: on a light one the whole range moves down, keeping its order, until
 * the lightest still stands out from white.
 */
export function tone(hex) {
  if (!tones.has(hex)) {
    const { L, C, H } = hexToOklch(hex);
    const light = oklchToHex({ L: 0.49 + (L - 0.5) * 0.4, C, H });
    const dark = L < 0.58 ? oklchToHex({ L: 0.58 - (0.58 - L) * 0.3, C, H }) : hex;
    tones.set(hex, `light-dark(${light}, ${dark})`);
  }
  return tones.get(hex);
}

let maps = { of: null };
/** A thing has the same colour on every page: the maps go by all the data, not by what is shown. */
function colourMaps() {
  const { data, ui } = app;
  const of = `${data.stamp}|${ui.period}|${today()}`;
  if (maps.of !== of) {
    const all = (field) => [...new Set(data.rows.map((row) => row[field] || "unknown"))];
    const devices = [THIS_COMPUTER, ...data.devices.filter((d) => !d.local).map((d) => d.name)];
    maps = {
      of,
      agent: agentColorMap(all("harness")),
      model: modelColorMap(all("model")),
      project: projectColorMap(colouredProjects(data, ui.period, today())),
      device: new Map(devices.map((name, i) => [name, PROJECT_CHART_COLORS[i]])),
    };
  }
  return maps;
}
export function colourOf(field, key) {
  const hex = key === OTHER ? null : colourMaps()[field]?.get(key);
  return hex ? tone(hex) : "var(--rest)";
}

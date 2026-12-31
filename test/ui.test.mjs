// The pages' figures, words and report. What they look like is for the eye (npm run dev).
process.env.TZ = "UTC";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { buildReport } from "../engine/app/export.mjs";
import { hexToOklch, oklchToHex } from "../engine/shared/chart.js";
import { activityLevel } from "../engine/stats/trend-forms-math.js";
import * as model from "../ui/model.js";
import { WORDS, translator } from "../ui/words.js";

const TODAY = "2026-12-30";
const row = (day, harness, name, input, extra = {}) => ({
  day, harness, model: name, session: `${harness}:${day}`, provider: "x", project: "/Users/demo/code/orbit",
  tokens: { input, output: 10, cacheRead: 100 }, messages: 2, cost: input / 1000, ...extra,
});
const rows = [
  row(TODAY, "claude", "opus", 1000, { hourly: { "09": { tokens: { input: 1000, output: 10, cacheRead: 100 }, messages: 2, cost: 1 } }, lastMs: 5, busyMs: 60000 }),
  row("2026-12-24", "codex", "gpt", 500, { machine: "Laptop", lastMs: 4 }),
  row("2026-12-23", "codex", "gpt", 300, { project: "unknown", lastMs: 3 }),
  row("2026-03-01", "claude", "opus", 50, { lastMs: 2 }),
  row("2025-06-01", "claude", "opus", 20, { session: "claude:rollup-2025-06-01", project: "unknown" }),
];
const data = { rows, config: { includeCache: false, weekStartsOn: 1 } };
const page = (name, state = {}, from = data) => model.derivePage(from, { page: name, period: "month", metric: "tokens", filters: {}, heatMode: "daily", ...state }, TODAY);

describe("figures", () => {
  it("covers rolling periods and compares each with as many days before", () => {
    const tokens = Object.fromEntries(model.PERIODS.map((period) => [period, page("overview", { period }).value]));
    assert.deepEqual(tokens, { day: 1010, week: 1520, month: 1830, year: 1890, all: 1920 });
    assert.deepEqual(model.previousRange("week", TODAY), { start: "2026-12-17", end: "2026-12-23" });
    assert.equal(page("overview", { period: "week" }).change.label, "+390.3%");
    assert.equal(page("overview", { period: "all" }).change, null);
  });

  it("counts cached tokens only when they are asked for", () => {
    assert.equal(model.summarize([rows[0]], true).tokens, 1110);
    assert.equal(model.summarize([rows[0]], false).tokens, 1010);
  });

  it("draws hours, days, weeks or months, and loses no usage doing so", () => {
    for (const [period, unit, count] of [["day", "hour", 24], ["week", "day", 7], ["month", "day", 30], ["year", "week", 53]]) {
      const { series } = page("models", { period });
      assert.deepEqual([series.unit, series.bars.length], [unit, count]);
      assert.equal(series.total, page("overview", { period }).value);
      assert.equal(series.bars.reduce((sum, bar) => sum + bar.value, 0), series.total);
    }
    const old = { ...data, rows: [...rows, row("2023-01-15", "claude", "opus", 5)] };
    const { series } = page("models", { period: "all" }, old);
    assert.deepEqual([series.unit, series.bars.length, series.total], ["month", 48, 1935]);
  });

  it("puts a day's usage without hours at the time of its last request", () => {
    const late = { ...data, rows: [row(TODAY, "claude", "opus", 90, { lastMs: Date.parse(`${TODAY}T15:20:00Z`) })] };
    assert.equal(page("models", { period: "day" }, late).series.bars[15].value, 100);
  });

  it("keeps the largest groups and folds the rest into one, unless the rest is one", () => {
    const many = (n) => Array.from({ length: n }, (_, i) => row(TODAY, "claude", `m${i}`, 100 - i));
    const items = (n) => model.stackOf(many(n), { period: "week", today: TODAY, metric: "tokens", keyOf: (r) => r.model, limit: 3 }).items;
    assert.deepEqual(items(4).map((i) => i.key), ["m0", "m1", "m2", "m3"]);
    assert.deepEqual(items(5).map((i) => i.key), ["m0", "m1", "m2", model.OTHER]);
    assert.ok(Math.abs(items(5).reduce((sum, i) => sum + i.share, 0) - 1) < 1e-9);
  });

  it("applies to a page the filters it shows, and only those", () => {
    const filters = { agent: "codex", device: "Laptop", project: "orbit" };
    assert.deepEqual(page("overview", { filters }).groups.agent.map((g) => [g.key, g.value]), [["codex", 510]]);
    assert.deepEqual(page("models", { filters }).models.map((m) => [m.name, m.tokens]), [["gpt", 510]]);
    assert.deepEqual(page("agents", { filters: { agent: "codex" } }).list.map((a) => a.id), ["claude", "codex"]);
    assert.deepEqual(model.keptFilters(rows, { agent: "codex", device: "Gone", project: undefined }), { agent: "codex" });
    assert.deepEqual(model.filterOptions(rows, "model", { agent: "codex", model: "opus" }).map((o) => o.key), ["gpt", "opus"]);
  });

  it("lays the year out in weeks that start on the chosen day and end today", () => {
    const { heatmap } = page("overview", { period: "day" });
    const days = heatmap.weeks.flat().filter(Boolean);
    assert.deepEqual([days.length, days.at(-1).day, days.at(-1).level, heatmap.total], [365, TODAY, 4, 1890]);
    assert.equal(new Date(`${heatmap.weeks[1][0].day}T12:00:00Z`).getUTCDay(), 1);
    const at = (mode, day) => model.heatmapOf(rows, { today: TODAY, metric: "tokens", includeCache: false, weekStartsOn: 1, mode }).weeks.flat().find((c) => c?.day === day).value;
    assert.deepEqual([at("weekly", "2026-12-22"), at("cumulative", "2026-12-22"), at("cumulative", TODAY)], [820, 90, 1920]);
  });

  it("opens the chosen agent or project, and the largest when it has no usage", () => {
    assert.equal(page("agents", { agent: "codex" }).detail.id, "codex");
    assert.equal(page("agents", { agent: "gone" }).detail.id, "claude");
    const { detail, list } = page("projects", { project: "orbit" });
    assert.deepEqual([detail.name, detail.sessionCount, list.length], ["orbit", 2, 1]);
    assert.equal(detail.series.total, 1520);
  });

  it("has nothing to show without rows, on any page", () => {
    for (const name of Object.keys(model.PAGE_FILTERS)) assert.equal(page(name, {}, { ...data, rows: [] }).empty, true, name);
  });

  it("gives colours to the largest projects of the period, whatever the filters", () => {
    assert.deepEqual(model.colouredProjects(data, "month", TODAY), ["orbit"]);
  });
});

describe("words", () => {
  const sources = ["ui", "ui/pages"].flatMap((dir) => readdirSync(new URL(`../${dir}/`, import.meta.url)).filter((f) => f.endsWith(".js")).map((f) => [f, readFileSync(new URL(`../${dir}/${f}`, import.meta.url), "utf8")]));

  it("has every word in both languages, with the same blanks", () => {
    assert.deepEqual(Object.keys(WORDS.zh).sort(), Object.keys(WORDS.en).sort());
    const blanks = (text) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();
    for (const key of Object.keys(WORDS.en)) assert.deepEqual(blanks(WORDS.zh[key]), blanks(WORDS.en[key]), key);
    assert.equal(translator("en")("minutesAgo", { n: 3 }), "3 min ago");
  });

  it("writes no key twice", () => {
    const source = sources.find(([f]) => f === "words.js")[1];
    for (const block of source.split("const zh")) {
      const keys = [...block.matchAll(/[{,\s](\w+): "/g)].map((m) => m[1]);
      assert.deepEqual(keys.filter((key, i) => keys.indexOf(key) !== i), []);
    }
  });

  it("uses only words it has, and has none it doesn't use", () => {
    const all = sources.filter(([f]) => f !== "words.js").map(([, s]) => s).join("\n") + readFileSync(new URL("../engine/app/sync.mjs", import.meta.url), "utf8") + readFileSync(new URL("../engine/worker.mjs", import.meta.url), "utf8");
    for (const [, key] of all.matchAll(/\bt\("(\w+)"/g)) assert.ok(WORDS.en[key], key);
    const named = new Set([...all.matchAll(/["'`](\w+)["'`]/g)].map((m) => m[1]));
    const made = /^(all(agent|model|project|device|provider)|tray(usage|quota|tokens|cost|none))$/; // put together from parts
    assert.deepEqual(Object.keys(WORDS.en).filter((key) => !named.has(key) && !made.test(key) && !new RegExp(`\\b${key}:`).test(all)), []);
  });
});

describe("report", () => {
  it("is one file with every module in it, and nothing private", async () => {
    const reading = { status: "ok", observedAt: 1, windows: [], account: "claude:me@mail.test", accounts: [{ label: "me@mail.test", windows: [] }] };
    const html = await buildReport({
      rows, plans: [{ id: "claude:me@mail.test", label: "me", harness: "claude", windows7d: [] }], config: { sources: [{ roots: ["/Users/me/secret"] }] }, zone: { table: [] }, timeZone: "", devices: [], stamp: "s", at: 1,
      quotas: { claude: { report: reading, lastGood: reading } }, sync: { url: "https://dav.test", username: "me" }, apiKeys: [{ name: "Work" }], dataDir: "/Users/me/.config", prefs: { theme: "dark" },
    }, { lang: "zh", theme: "</script>" });
    const { imports } = JSON.parse(/<script type="importmap">(.*?)<\/script>/s.exec(html)[1]);
    const sources = Object.entries(imports).map(([name, url]) => [name, Buffer.from(url.split(",")[1], "base64").toString()]);
    assert.ok(sources.length > 15);
    for (const [name, source] of sources) {
      for (const [, needed] of source.matchAll(/^(?:import|export)\s[^;"']*?\sfrom\s*"([^"]+)"/gm)) assert.ok(imports[needed], `${name} needs ${needed}`);
      assert.doesNotMatch(source, /^import .*node:/m, name); // a browser runs it
    }
    const report = html.split("__USAGE_MONITOR_REPORT__ = ")[1];
    assert.doesNotMatch(report, /mail\.test|dav\.test|secret|\/Users\/me|"Work"/);
    assert.match(report, /"theme":"auto","lang":"zh"/);
  });
});

it("activity levels: none for zero, top step for the busiest cell", () => {
  assert.equal(activityLevel(0, 100), -1);
  assert.equal(activityLevel(5, 0), -1);
  assert.equal(activityLevel(100, 100), 4);
  assert.equal(activityLevel(1, 100), 0);
  assert.ok(activityLevel(30, 100) > activityLevel(5, 100));
});

it("moves chart colours for a light page without changing their order", () => {
  const lightOf = (hex) => { const { L, C, H } = hexToOklch(hex); return hexToOklch(oklchToHex({ L: 0.49 + (L - 0.5) * 0.4, C, H })).L; };
  const [dark, mid, pale] = ["#6b6f89", "#aab0d2", "#cdd3f3"].map(lightOf);
  assert.ok(dark < mid && mid < pale && pale < 0.7);
});

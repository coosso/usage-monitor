// The charts. Colour tells things apart and is the same for a thing on every
// page; amounts are lengths, heights and, in the calendar, one hue's steps.
import { TOKEN_PART_COLORS } from "../engine/shared/chart.js";
import { formatInt, monthLabel, weekdayLabels } from "../engine/stats/analytics.js";
import { activityLevel } from "../engine/stats/trend-forms-math.js";
import { amount, app, axisFigure, colourOf, compact, dayName, figure, logoOf, nameOf, percent, stepName, stepTick, t, tone } from "./app.js";
import { h, icon, logo, svg, tipOf } from "./dom.js";
import { OTHER } from "./model.js";

export const dot = (colour) => h("i", { class: "dot", style: { background: colour } });
/** A thing's mark: its logo in its colour, or a dot when it has none. */
export function mark(field, key, provider) {
  const file = logoOf(field, key, provider);
  return h("span", { class: "mark", style: { color: colourOf(field, key) } }, file ? logo(file) : dot(colourOf(field, key)));
}

// ---- Parts of a whole ----

/** One bar split by share; its parts are `{ name, value, colour, onclick }`. */
export function ribbon(parts, { format = compact } = {}) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  return h("div", { class: "ribbon" }, parts.filter((part) => part.value > 0).map((part) =>
    h(part.onclick ? "button" : "span", {
      style: { flexGrow: part.value / total, background: part.colour }, onclick: part.onclick, tabindex: part.onclick ? "-1" : null, "aria-hidden": "true",
      tip: tipOf(part.name, [{ colour: part.colour, name: percent(part.value / total), value: format(part.value) }]),
    })));
}

/** A ribbon with each of its parts written out under it. */
export function shares(parts, { format = compact, exact = format } = {}) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  return h("div", { class: "composition" },
    ribbon(parts, { format: exact }),
    h("div", { class: "keys" }, parts.map((part) => h(part.onclick ? "button" : "span", { tip: `${part.name}: ${exact(part.value)}`, onclick: part.onclick },
      dot(part.colour), h("span", { class: "dim" }, part.name), h("b", null, format(part.value)), h("span", { class: "dim" }, percent(total ? part.value / total : 0))))));
}

/** What the tokens of a sum are. */
export const composition = (summary) => shares(["input", "output", "cacheRead", "cacheWrite"]
  .map((key) => ({ name: t(key), value: summary[key], colour: tone(TOKEN_PART_COLORS[key]) })), { exact: formatInt });

export const legend = (field, items) => h("div", { class: "keys" }, items.map((item) =>
  h("span", null, dot(colourOf(field, item.key)), h("span", null, nameOf(field, item.key, item.name)), h("span", { class: "dim" }, percent(item.share)))));

// ---- Axes ----

const STEPS = [1, 1.2, 1.6, 2, 2.4, 3, 4, 5, 6, 8, 10];
const HOURS = [0.5, 1, 2, 4, 6, 8, 12, 16, 24, 32, 48, 72, 96, 144, 192, 240, 336, 480, 720, 960];
/** The end of an axis: a round figure whose half is one too. */
export function axisTop(value, metric) {
  if (!(value > 0)) return 1;
  if (metric === "active") {
    const hours = HOURS.find((n) => n * 3600000 >= value);
    if (hours) return hours * 3600000;
  }
  if (metric === "requests" && value <= 4) return value <= 2 ? 2 : 4;
  const size = 10 ** Math.floor(Math.log10(value));
  return size * STEPS.find((step) => step * size >= value * 0.9999);
}

/** A plot with its scale on the left and `below` under it; `height` in pixels, or a grid row's size. */
export function framed(plot, { top, metric, height, below }) {
  return h("div", { class: "frame", style: { gridTemplateRows: `${typeof height === "number" ? `${height}px` : height} auto` } },
    h("div", { class: "scale tiny dim" }, [top, top / 2, 0].map((value) => h("span", null, axisFigure(value, metric)))),
    h("div", { class: "plot" }, h("i", { class: "rule" }), h("i", { class: "rule half" }), h("i", { class: "rule zero" }), plot),
    below);
}

/** At most `most` dates spread over the steps, the first and last among them; a week has room for each of its days. */
export function ticks({ unit, bars }, most = null) {
  const n = bars.length;
  const shown = Math.min(n, most ?? (n <= 7 && unit !== "week" ? 7 : 6));
  const at = new Set(Array.from({ length: shown }, (_, i) => (shown === 1 ? 0 : Math.round((i * (n - 1)) / (shown - 1)))));
  return h("div", { class: "ticks tiny dim" }, [...at].map((i) => h("span", {
    class: n > 7 && i === 0 ? "first" : n > 7 && i === n - 1 ? "last" : null, style: { left: `${((i + 0.5) / n) * 100}%` },
  }, stepTick(unit, bars[i]))));
}

// ---- Over time ----

function stepTip(series, field, i, metric) {
  const parts = series.items.filter((item) => item.values[i] > 0)
    .sort((a, b) => (a.key === OTHER) - (b.key === OTHER) || b.values[i] - a.values[i])
    .map((item) => ({ colour: colourOf(field, item.key), name: nameOf(field, item.key, item.name), value: figure(item.values[i], metric) }));
  return tipOf(`${stepName(series.unit, series.bars[i])} · ${amount(series.bars[i].value, metric)}`, parts);
}

/** Bars split into the groups of a field, the largest at the bottom. */
export function stackedBars(series, { metric, field, height = 190, dates }) {
  const top = axisTop(series.top, metric);
  const columns = series.bars.map((bar, i) => h("div", { tip: stepTip(series, field, i, metric) },
    bar.value > 0 && h("div", { style: { height: `${(bar.value / top) * 100}%` } },
      series.items.filter((item) => item.values[i] > 0).reverse()
        .map((item) => h("i", { style: { flexGrow: item.values[i] / bar.value, background: colourOf(field, item.key) } })))));
  return framed(h("div", { class: "bars" }, columns), { top, metric, height, below: ticks(series, dates) });
}

/** A curve through points that eases from one to the next with flat tangents, so it never overshoots. */
function curve(points, start) {
  return points.map(([x, y], i) => {
    if (i === 0) return `${start}${x.toFixed(2)},${y.toFixed(2)}`;
    const [px, py] = points[i - 1];
    if (py === y) return `L${x.toFixed(2)},${y.toFixed(2)}`;
    const mid = ((px + x) / 2).toFixed(2);
    return `C${mid},${py.toFixed(2)} ${mid},${y.toFixed(2)} ${x.toFixed(2)},${y.toFixed(2)}`;
  }).join("");
}
/** Values as points at the middle of their steps, carried flat to both sides. */
function pointsOf(values, yOf) {
  const points = values.map((value, i) => [((i + 0.5) / values.length) * 100, yOf(value)]);
  return [[0, points[0][1]], ...points, [100, points.at(-1)[1]]];
}
const area = (d, colour, opacity) => `<path d="${d}" style="fill:${colour};fill-opacity:${opacity}"/>`;
const stroke = (d, colour) => `<path d="${d}" style="stroke:${colour}" class="stroke"/>`;
const picture = (body) => svg(`<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${body}</svg>`);
const hover = (n, tipAt) => h("div", { class: "hover" }, Array.from({ length: n }, (_, i) => h("div", { tip: tipAt(i) })));

/** The groups of a field stacked into one curve: what they came to together, and each one's part of it. */
export function stackedAreas(series, { metric, field, height = 180 }) {
  const top = axisTop(series.top, metric);
  const yOf = (value) => 100 - (value / top) * 100;
  let below = series.bars.map(() => 0);
  const bands = series.items.map((item) => {
    const above = below.map((value, i) => value + item.values[i]);
    const [lower, upper] = [below, above].map((values) => pointsOf(values, yOf));
    below = above;
    const colour = colourOf(field, item.key);
    return [area(`${curve(upper, "M")}${curve(lower.reverse(), "L")}Z`, colour, 0.3), stroke(curve(upper, "M"), colour)];
  });
  return framed([
    picture([...bands.map((b) => b[0]), ...bands.map((b) => b[1])].join("")),
    hover(series.bars.length, (i) => stepTip(series, field, i, metric)),
  ], { top, metric, height, below: ticks(series) });
}

/** One group's course on a scale of its own. */
export function sparkline(series, key, { metric, field }) {
  const values = series.lines.get(key);
  if (!values) return h("div", { class: "spark" });
  const colour = colourOf(field, key);
  const peak = Math.max(...values);
  const line = curve(pointsOf(values, (value) => 94 - (value / peak) * 84), "M");
  return h("div", { class: "spark" },
    picture(area(`${line}L100,100L0,100Z`, colour, 0.16) + stroke(line, colour)),
    hover(values.length, (i) => tipOf(nameOf(field, key), [{ colour, name: stepName(series.unit, series.bars[i]), value: figure(values[i], metric) }])));
}

/** Which groups were in use when: a row each, darker where there was more. `about` tells more of one, and `foot` stands under them. */
export function matrix(series, groups, { metric, field, chosen, onpick, about, foot }) {
  const items = groups.map((group) => ({ ...group, values: series.lines.get(group.key) ?? series.bars.map(() => 0) }));
  const top = Math.max(...[...series.lines.values()].flat());
  return h("div", { class: "matrix" },
    items.map((item) => {
      const name = nameOf(field, item.key, item.name);
      const colour = colourOf(field, item.key);
      return h("button", { class: item.key === chosen ? "on" : null, "aria-label": t("open", { name }), "aria-pressed": String(item.key === chosen), onclick: () => onpick(item.key) },
        h("span", { class: "name", tip: `${name}\n${about(item)}` }, mark(field, item.key), h("span", { class: "cut" }, name)),
        h("span", { class: "cells" }, item.values.map((value, i) => h("i", {
          class: `s${activityLevel(value, top) + 1}`, style: value > 0 ? { background: colour } : null,
          tip: tipOf(name, [{ colour, name: stepName(series.unit, series.bars[i]), value: amount(value, metric) }]),
        }))),
        h("b", null, figure(item.value, metric)), h("span", { class: "small dim" }, percent(item.share)));
    }),
    h("div", { class: "axis" }, h("span"), ticks(series), h("span"), h("span")),
    h("div", { class: "steps tiny dim" }, foot, h("span", { class: "space" }), t("less"), [0, 1, 2, 3, 4, 5].map((step) => h("i", { class: `s${step}` })), t("more")));
}

// ---- The year ----

/** A calendar of the past year. `cell` sizes itself to the card (style.css). */
export function heatmap({ weeks, months, total }, { metric, mode, day, onpick }) {
  const names = weekdayLabels(app.data.config.weekStartsOn === 1 ? 1 : 0, app.lang);
  const about = (cell) => ({ daily: dayName(cell.day, { weekday: true }), weekly: t("weekOf", { day: dayName(cell.start) }), cumulative: t("throughDay", { day: dayName(cell.day) }) })[mode];
  return h("div", { class: `year ${app.data.config.palette}` },
    h("div", { class: "calendar", style: { gridTemplateColumns: `28px repeat(${weeks.length}, minmax(0, 1fr))` } },
      months.map((m) => h("span", { class: "month tiny dim", style: { gridColumn: `${m.week + 2} / span 3` } }, monthLabel(m.day, app.lang))),
      names.map((name, i) => (i % 2 ? null : h("span", { class: "weekday tiny dim", style: { gridRow: i + 2 } }, name))),
      weeks.flatMap((week, x) => week.map((cell, y) => cell && h("i", {
        class: `l${cell.level}${cell.day === day ? " on" : ""}`, style: { gridColumn: x + 2, gridRow: y + 2 },
        tip: tipOf(about(cell), [{ name: amount(cell.value, metric), value: "" }]), onclick: () => onpick(cell.day),
      })))),
    h("div", { class: "steps tiny dim" },
      h("span", null, t("pastYear", { value: amount(total, metric) })), h("span", { class: "space" }), t("less"), [0, 1, 2, 3, 4].map((level) => h("i", { class: `l${level}` })), t("more")));
}

// ---- Lists ----

/** A row with a bar: a thing's mark and name, its figure, and how it compares with the largest. */
export function barRow({ lead, name, share, value, width, colour, onclick, label = null, tip = null }) {
  return h(onclick ? "button" : "div", { class: "row", onclick, "aria-label": label, tip },
    h("span", { class: "line" }, lead, h("span", { class: "cut name" }, name), h("b", null, value), h("span", { class: "share dim" }, percent(share))),
    h("span", { class: "track" }, width > 0 && h("i", { style: { width: `${width * 100}%`, background: colour } })));
}

/** Groups in one card: the bar they make together, then the largest of them. */
export function distribution({ title, sub, field, groups, metric, limit = 5, onpick, onall }) {
  const shown = groups.filter((g) => g.value > 0).slice(0, limit);
  const rest = groups.slice(limit).reduce((sum, g) => sum + g.value, 0);
  const parts = shown.map((g) => ({ name: nameOf(field, g.key, g.name), value: g.value, colour: colourOf(field, g.key), onclick: () => onpick(g.key) }));
  if (rest > 0) parts.push({ name: t("other"), value: rest, colour: "var(--rest)" });
  return h("section", { class: "card" },
    h("header", null, h("div", { class: "heads" }, h("h2", null, title), h("span", { class: "small dim" }, sub)),
      onall && h("button", { class: "link", onclick: onall, "aria-label": `${t("viewAll")}: ${title}` }, t("viewAll"), icon("next"))),
    ribbon(parts, { format: (value) => figure(value, metric) }),
    h("div", { class: "list" }, shown.map((g) => {
      const name = nameOf(field, g.key, g.name);
      return h("button", { onclick: () => onpick(g.key), "aria-label": t("open", { name }) },
        mark(field, g.key, g.provider), h("span", { class: "cut name", tip: name }, name), h("b", null, figure(g.value, metric)), h("span", { class: "share dim" }, percent(g.share)));
    })));
}

/** Figures in a strip: `{ label, value, note, tip }`. */
export const figures = (items) => h("div", { class: "figures" }, items.filter(Boolean).map(({ label, value, note, tip }) =>
  h("div", { tip }, h("span", { class: "small dim cut" }, label), h("b", null, value), note && h("span", { class: "small dim cut" }, note))));

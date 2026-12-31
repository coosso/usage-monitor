import { formatCost, formatInt } from "../../engine/stats/analytics.js";
import { amount, app, colourOf, compact, count, dayName, duration, figure, nameOf, percent, t, today } from "../app.js";
import { composition, figures, heatmap, mark, shares } from "../charts.js";
import { card, empty, h, segmented } from "../dom.js";
import { HEAT_MODES } from "../model.js";

const daysOf = (n) => count(n, "days", "dayOne");

/** How a figure moved against the period before. */
export function changeOf(change) {
  if (!change || change.kind === "none") return null;
  if (change.kind === "new") return t("newHere");
  return change.label;
}

/** The period in figures, and in its parts. */
function usage({ summary: s, change, metric, devices: groups }) {
  const { ui } = app;
  const moved = changeOf(change);
  const note = (id, usual) => (id === metric && moved ? t("vsBefore", { change: moved }) : usual);
  const devices = groups.filter((g) => g.value > 0);
  const choose = (device) => { ui.filters = { ...ui.filters, device: ui.filters.device === device ? undefined : device }; app.render(); };
  return card({},
    figures([
      { label: t("tokens"), value: compact(s.tokens), note: note("tokens", s.reasoning > 0 && t("reasoningTip", { n: compact(s.reasoning) })), tip: formatInt(s.tokens) },
      { label: t("cost"), value: formatCost(s.cost), note: note("cost", s.requests > 0 && t("perRequest", { n: formatCost(s.cost / s.requests) })) },
      { label: t("requests"), value: formatInt(s.requests), note: note("requests", count(s.sessions, "sessionsOf", "sessionOne")) },
      { label: t("active"), value: duration(s.activeMs), note: note("active", s.longestMs > 0 && t("longestTask", { time: duration(s.longestMs) })), tip: t("activeTip") },
      { label: t("cacheHit"), value: s.cacheHit == null ? "—" : percent(s.cacheHit), note: `${compact(s.cacheRead)} ${t("tokenUnit")}` },
    ]),
    h("div", { class: "pair" },
      h("div", null, h("h3", null, t("composition")), composition(s)),
      devices.length > 1 && h("div", null, h("h3", null, t("byDevice")), shares(devices.map((g) => ({
        name: nameOf("device", g.key), value: g.value, colour: colourOf("device", g.key), onclick: () => choose(g.key),
      })), { format: (value) => figure(value, metric) }))));
}

/** The past year, and what the chosen day was made of. */
function activity({ heatmap: year, day: { day, summary, agent, model }, streak, peak, metric }) {
  const { ui } = app;
  const facts = [`${t("streak")} ${daysOf(streak.current)}`, t("longestStreak", { n: daysOf(streak.longest) }), peak && `${t("peakDay")} ${dayName(peak.day)}`].filter(Boolean).join(" · ");
  return card({
    title: t("activity"), sub: facts,
    side: segmented(t("activity"), ui.heatMode, HEAT_MODES.map((mode) => [mode, t(mode)]), (mode) => { ui.heatMode = mode; app.render(); }),
  },
    heatmap(year, { metric, mode: ui.heatMode, day, onpick: (picked) => { ui.day = picked; app.render(); } }),
    h("div", { class: "day" },
      h("div", { class: "line" }, h("b", null, dayName(day, { weekday: day !== today() })), h("span", { class: "small dim" }, summary.requests > 0 ? `${compact(summary.tokens)} ${t("tokenUnit")} · ${formatCost(summary.cost)}` : t("noUsage")), h("span", { class: "space" }),
        agent && h("span", { class: "line small" }, mark("agent", agent), nameOf("agent", agent)),
        model && h("span", { class: "line small" }, mark("model", model.key, model.provider), h("span", { class: "cut" }, nameOf("model", model.key)))),
      summary.requests > 0 && composition(summary)));
}

export const overviewPage = (view) => [view.empty ? card({}, empty(t("noMatch"), t("noMatchDesc"))) : usage(view), activity(view)];

import { formatCost, formatInt } from "../../engine/stats/analytics.js";
import { amount, app, compact, count, dayName, duration, figure, nameOf, percent, t, today } from "../app.js";
import { composition, distribution, figures, heatmap, mark } from "../charts.js";
import { card, h, segmented } from "../dom.js";
import { HEAT_MODES } from "../model.js";
import { quotaGlance } from "./quota.js";

export const daysOf = (n) => count(n, "days", "dayOne");

/** How a figure moved against the period before. */
export function changeOf(change) {
  if (!change || change.kind === "none") return null;
  if (change.kind === "new") return t("newHere");
  return change.label;
}

function strip({ summary: s, value, change, peak, streak, metric }) {
  const main = { tokens: t("tokens"), cost: t("cost"), requests: t("requests"), active: t("active") }[metric];
  const moved = changeOf(change);
  const others = {
    tokens: { label: t("tokens"), value: compact(s.tokens), note: s.reasoning > 0 ? t("reasoningTip", { n: compact(s.reasoning) }) : null, tip: formatInt(s.tokens) },
    cost: { label: t("cost"), value: formatCost(s.cost), note: s.requests > 0 ? t("perRequest", { n: formatCost(s.cost / s.requests) }) : null },
    requests: { label: t("requests"), value: formatInt(s.requests), note: count(s.sessions, "sessionsOf", "sessionOne") },
    active: { label: t("active"), value: duration(s.activeMs), tip: t("activeTip") },
  };
  const { [metric]: _shown, ...rest } = others;
  return figures([
    { label: main, value: figure(value, metric), note: moved ? t("vsBefore", { change: moved }) : others[metric].note, tip: others[metric].tip },
    ...Object.values(rest),
    { label: t("cacheHit"), value: s.cacheHit == null ? "—" : percent(s.cacheHit), note: `${compact(s.cacheRead)} ${t("tokenUnit")}` },
    { label: t("peakDay"), value: peak ? figure(peak.value, metric) : "—", note: peak && dayName(peak.day) },
    s.longestMs > 0 && { label: t("longestTask"), value: duration(s.longestMs) },
    { label: t("streak"), value: daysOf(streak.current), note: t("longestStreak", { n: daysOf(streak.longest) }) },
  ]);
}

const glance = (title, { summary, agent, model }) => h("div", null,
  h("div", { class: "line" }, h("span", { class: "small dim" }, title), h("b", null, compact(summary.tokens)), h("span", { class: "small dim" }, formatCost(summary.cost)), h("span", { class: "space" }),
    agent && h("span", { class: "small", tip: nameOf("agent", agent) }, mark("agent", agent)),
    model && h("span", { class: "small cut" }, mark("model", model.key, model.provider), nameOf("model", model.key))),
  composition(summary));

export function overviewPage(view) {
  const { ui } = app;
  const { metric, groups } = view;
  const go = (page, change) => { Object.assign(ui, { page, ...change }); app.render({ top: true }); };
  const sub = (field, many, one) => `${count(groups[field].length, many, one)} · ${amount(groups[field].reduce((sum, g) => sum + g.value, 0), metric)}`;
  return [
    quotaGlance(),
    card({}, strip(view)),
    card({
      title: t("activity"), sub: t("pickDay"),
      side: segmented(t("activity"), ui.heatMode, HEAT_MODES.map((mode) => [mode, t(mode)]), (mode) => { ui.heatMode = mode; app.render(); }),
    },
      heatmap(view.heatmap, { metric, mode: ui.heatMode, day: view.day.day, onpick: (day) => { ui.day = day; app.render(); } }),
      h("div", { class: "glances" }, glance(t(view.period), view.total), glance(dayName(view.day.day, { weekday: view.day.day !== today() }), view.day))),
    h("div", { class: "grid thirds" },
      distribution({ title: t("byModel"), sub: sub("model", "modelsOf", "modelOne"), field: "model", groups: groups.model, metric, onpick: (model) => go("models", { filters: { ...ui.filters, model } }), onall: () => go("models") }),
      distribution({ title: t("byAgent"), sub: sub("agent", "agentsOf", "agentOne"), field: "agent", groups: groups.agent, metric, onpick: (agent) => go("agents", { agent }), onall: () => go("agents") }),
      distribution({ title: t("byProject"), sub: sub("project", "projectsOf", "projectOne"), field: "project", groups: groups.project, metric, onpick: (project) => go("projects", { project }), onall: () => go("projects") }),
      app.data.devices.length > 1 && distribution({
        title: t("byDevice"), sub: sub("device", "devicesOf", "deviceOne"), field: "device", groups: groups.device, metric,
        onpick: (device) => { ui.filters = ui.filters.device === device ? {} : { ...ui.filters, device }; app.render(); },
      })),
  ];
}


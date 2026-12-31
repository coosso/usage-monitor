// Agents and projects: a list at the left, and all about the one chosen at
// the right. Each has the other in it, and opens it.
import { dayKeyAt, formatCost, formatInt } from "../../engine/stats/analytics.js";
import { ago, amount, app, colourOf, compact, count, dayName, duration, figure, nameOf, percent, stamp, t } from "../app.js";
import { barRow, composition, figures, legend, mark, matrix, stackedAreas, stackedBars } from "../charts.js";
import { card, h, more, shownOf } from "../dom.js";
import { THIS_COMPUTER } from "../model.js";

const LISTED = 8;
const PARTS = 5;
const SESSIONS = 8;

export function openAgent(agent) {
  Object.assign(app.ui, { page: "agents", agent, sessionsOf: null, filters: { ...app.ui.filters, project: undefined } });
  app.render({ top: true });
}
export function openProject(project) {
  Object.assign(app.ui, { page: "projects", project, sessionsOf: null, filters: { ...app.ui.filters, agent: undefined } });
  app.render({ top: true });
}

const hitOf = (entry) => { const all = entry.input + entry.cacheRead; return all > 0 ? percent(entry.cacheRead / all) : "—"; };

/** The parts of the chosen one along another field, with bars. */
function parts(title, field, entries, metric, onpick) {
  const key = `${app.ui.page}-${field}`;
  const top = entries[0]?.value || 1;
  return h("div", null, h("h3", null, title),
    h("div", { class: "rows" }, shownOf(key, entries, PARTS).map((e) => {
      const id = e.key ?? e.name;
      const name = nameOf(field, id, e.name);
      return barRow({
        lead: mark(field, id), name, value: figure(e.value, metric), share: e.share, width: e.value / top, colour: colourOf(field, id), onclick: onpick && (() => onpick(id)), label: onpick && t("open", { name }),
        tip: `${name}\n${formatInt(e.requests)} ${t("requestUnit")} · ${count(e.sessions, "sessionsOf", "sessionOne")} · ${formatCost(e.cost)}`,
      });
    })),
    entries.length > PARTS && more(key, entries.length));
}

/** The newest sessions: `field` is the one the page is not about. */
function sessions(detail, field, onpick) {
  const { ui } = app;
  const idOf = (s) => (field === "project" ? s.projectKey : s.agent);
  const nameIn = (s) => nameOf(field, idOf(s) ?? "unknown", s.projectName);
  const seen = new Map(detail.sessionList.filter(idOf).map((s) => [idOf(s), nameIn(s)]));
  const only = seen.has(ui.sessionsOf) ? ui.sessionsOf : null;
  const list = detail.sessionList.filter((s) => only == null || idOf(s) === only);
  const key = `${ui.page}-sessions`;
  const pill = (id, name) => h("button", { class: `pill${id === only ? " on" : ""}`, "aria-pressed": String(id === only), onclick: () => { ui.sessionsOf = id; app.render(); } }, name);
  const devices = new Set(detail.sessionList.map((s) => s.machine)).size > 1;
  return h("div", null,
    h("div", { class: "line wrap" }, h("h3", null, t("recentSessions")), h("span", { class: "small dim" }, formatInt(detail.sessionCount)), h("span", { class: "space" }),
      seen.size > 1 && [pill(null, t("every")), [...seen].slice(0, 4).map(([id, name]) => pill(id, name))]),
    list.length === 0 ? h("p", { class: "dim" }, t("noSessions")) : h("div", { class: "table" }, h("table", { class: "sessions" },
      h("thead", null, h("tr", null, [t(field), t("model"), t("requests"), t("tokens"), t("cost"), t("active"), t("ended", { time: "" })].map((name) => h("th", null, name)))),
      h("tbody", null, shownOf(key, list, SESSIONS).map((s) => {
        const id = idOf(s);
        return h("tr", { tip: `${t("started", { time: stamp(s.firstMs) })}\n${t("ended", { time: stamp(s.lastMs) })}${s.subpath ? `\n${s.subpath}` : ""}` },
          h("td", null, id ? h("button", { class: "line name", onclick: () => onpick(id), "aria-label": t("open", { name: nameIn(s) }) }, mark(field, id), h("span", { class: "cut" }, nameIn(s))) : h("span", { class: "dim" }, nameIn(s))),
          h("td", null, h("span", { class: "line" }, h("span", { class: "cut" }, nameOf("model", s.model)), s.otherModels > 0 && h("span", { class: "tag" }, `+${s.otherModels}`), devices && s.machine && h("span", { class: "tag" }, s.machine))),
          h("td", null, formatInt(s.requests)), h("td", { class: "strong" }, compact(s.tokens)), h("td", null, formatCost(s.cost)), h("td", null, duration(s.busyMs)), h("td", null, ago(s.lastMs)));
      })))),
    list.length > SESSIONS && more(key, list.length));
}

function detailCards(field, d, { name, sub, side, trend, sections }, metric) {
  return h("div", { class: "detail" },
    card({ title: h("span", { class: "line" }, mark(field, d.id ?? d.key), name), sub, side }, figures([
      { label: t("tokens"), value: compact(d.tokens), note: `${compact(d.input)} / ${compact(d.output)}`, tip: `${t("input")} ${formatInt(d.input)}\n${t("output")} ${formatInt(d.output)}` },
      { label: t("cost"), value: formatCost(d.cost), note: d.requests > 0 && t("perRequest", { n: formatCost(d.cost / d.requests) }) },
      { label: t("requests"), value: formatInt(d.requests), note: count(d.sessions, "sessionsOf", "sessionOne") },
      { label: t("active"), value: duration(d.busyMs), note: d.firstMs && t("first", { day: dayName(dayKeyAt(d.firstMs)) }), tip: t("activeTip") },
      { label: t("cacheHit"), value: hitOf(d), note: t("perRequest", { n: compact(d.avgTokensPerReq) }), tip: t("perRequestTokens") },
    ]), d.rollupTokens > 0 && h("p", { class: "small dim" }, t("imported", { n: compact(d.rollupTokens) }))),
    card({ title: trend, sub: amount(d.series.total, metric) },
      stackedBars(d.series, { metric, field: field === "agent" ? "model" : "agent", height: 110 }), legend(field === "agent" ? "model" : "agent", d.series.items)),
    card({}, h("div", { class: "halves" }, sections)));
}

const devicesTag = (machines) => machines.length > 1 && h("div", { class: "keys" }, machines.map((m) => h("span", { class: "tag" }, nameOf("device", m ?? THIS_COMPUTER))));

export function agentsPage({ list, detail, series, total, metric }) {
  const { ui } = app;
  const top = list[0].value || 1;
  const pick = (agent) => { Object.assign(ui, { agent, sessionsOf: null }); app.render(); };
  return [
    card({ title: t("agentTrend"), sub: amount(series.total, metric) }, stackedAreas(series, { metric, field: "agent" }), legend("agent", series.items)),
    h("div", { class: "workspace" },
      card({ title: t("agents"), sub: `${count(list.length, "agentsOf", "agentOne")} · ${amount(total, metric)}`, kind: "side" }, h("div", { class: "rows" }, list.map((a) => barRow({
        lead: mark("agent", a.id), name: nameOf("agent", a.id), value: figure(a.value, metric), share: a.share, width: a.value / top, colour: colourOf("agent", a.id), on: a.id === detail.id, onclick: () => pick(a.id),
        sub: [`${count(a.projectCount, "projectsOf", "projectOne")} · ${count(a.sessions, "sessionsOf", "sessionOne")}`, metric === "cost" ? compact(a.tokens) : formatCost(a.cost)],
      })))),
      detailCards("agent", detail, {
        name: nameOf("agent", detail.id), trend: t("modelsUsed"), side: devicesTag(detail.machines),
        sub: [count(detail.projectCount, "projectsOf", "projectOne"), count(detail.modelCount, "modelsOf", "modelOne"), detail.lastMs && t("lastActive", { time: ago(detail.lastMs) })].filter(Boolean).join(" · "),
        sections: [
          h("div", { class: "wide" }, h("h3", null, t("composition")), composition(detail)),
          parts(t("topProjects"), "project", detail.projects, metric, openProject), parts(t("modelsUsed"), "model", detail.models, metric),
          h("div", { class: "wide" }, sessions(detail, "project", openProject)),
        ],
      }, metric)),
  ];
}

export function projectsPage({ list, detail, series, total, metric, unknownTokens }) {
  const { ui } = app;
  const top = list[0].value || 1;
  const pick = (project) => { Object.assign(ui, { project, sessionsOf: null }); app.render(); };
  const chosenAt = list.findIndex((p) => p.key === detail.key);
  const shown = shownOf("projects", list, Math.max(LISTED, chosenAt < 20 ? chosenAt + 1 : 0));
  return [
    card({ title: t("projectTrend"), sub: amount(series.total, metric) }, matrix(series, { metric, field: "project", chosen: detail.key, onpick: pick })),
    h("div", { class: "workspace" },
      card({ title: t("projects"), sub: `${count(list.length, "projectsOf", "projectOne")} · ${amount(total, metric)}`, kind: "side" },
        h("div", { class: "rows" }, shown.map((p) => barRow({
          lead: mark("project", p.key), name: nameOf("project", p.key, p.name), value: figure(p.value, metric), share: p.share, width: p.value / top, colour: colourOf("project", p.key), on: p.key === detail.key, onclick: () => pick(p.key),
          sub: [`${count(p.sessions, "sessionsOf", "sessionOne")} · ${ago(p.lastMs)}`, p.agents.slice(0, 2).map((id) => nameOf("agent", id)).join(", ") + (p.agents.length > 2 ? ` +${p.agents.length - 2}` : "")],
        }))),
        list.length > LISTED && more("projects", list.length),
        unknownTokens > 0 && h("p", { class: "small dim" }, t("noProjectNote", { n: compact(unknownTokens) }))),
      detailCards("project", detail, {
        name: nameOf("project", detail.key, detail.name), trend: t("agentsUsed"), side: devicesTag(detail.machines),
        sub: h("span", { tip: detail.paths.join("\n") }, detail.paths[0], detail.paths.length > 1 && ` · ${t("mergedPaths", { n: detail.paths.length })}`),
        sections: [
          h("div", { class: "wide" }, h("h3", null, t("composition")), composition(detail)),
          parts(t("agentsUsed"), "agent", detail.agents, metric, openAgent), parts(t("modelsUsed"), "model", detail.models, metric),
          h("div", { class: "wide" }, sessions(detail, "agent", openAgent)),
        ],
      }, metric)),
  ];
}


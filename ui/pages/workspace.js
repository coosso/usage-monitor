// Agents and projects: all of them over time, and below it all about the one
// chosen there. Each has the other in it, and opens it.
import { dayKeyAt, formatCost, formatInt } from "../../engine/stats/analytics.js";
import { ago, amount, app, colourOf, compact, count, dayName, duration, figure, nameOf, percent, stamp, t } from "../app.js";
import { barRow, composition, figures, legend, mark, matrix, stackedAreas, stackedBars } from "../charts.js";
import { card, h, more, shownOf } from "../dom.js";
import { THIS_COMPUTER } from "../model.js";

const LISTED = 8;
const PARTS = 5;
const SESSIONS = 8;

export function openAgent(agent) {
  Object.assign(app.ui, { agent, sessionsOf: { ...app.ui.sessionsOf, project: null }, filters: { ...app.ui.filters, project: undefined } });
  app.render();
  app.show("agents");
}
export function openProject(project) {
  Object.assign(app.ui, { project, sessionsOf: { ...app.ui.sessionsOf, agent: null }, filters: { ...app.ui.filters, agent: undefined } });
  app.render();
  app.show("projects");
}

const hitOf = (entry) => { const all = entry.input + entry.cacheRead; return all > 0 ? percent(entry.cacheRead / all) : "—"; };

/** The parts of the chosen one, `of` agents or projects, along another field, with bars. */
function parts(of, title, field, entries, metric, onpick) {
  const key = `${of}-${field}`;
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

/** The newest sessions of an agent by `field` project, or the other way round. */
function sessions(detail, field, onpick) {
  const { ui } = app;
  const idOf = (s) => (field === "project" ? s.projectKey : s.agent);
  const nameIn = (s) => nameOf(field, idOf(s) ?? "unknown", s.projectName);
  const seen = new Map(detail.sessionList.filter(idOf).map((s) => [idOf(s), nameIn(s)]));
  const only = seen.has(ui.sessionsOf[field]) ? ui.sessionsOf[field] : null;
  const list = detail.sessionList.filter((s) => only == null || idOf(s) === only);
  const key = `sessions-${field}`;
  const pill = (id, name) => h("button", { class: `pill${id === only ? " on" : ""}`, "aria-pressed": String(id === only), onclick: () => { ui.sessionsOf[field] = id; app.render(); } }, name);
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

function detailCards(field, d, { name, sub, side, sections }, metric) {
  return [
    card({ title: h("span", { class: "line" }, mark(field, d.id ?? d.key), name), sub, side }, figures([
      { label: t("tokens"), value: compact(d.tokens), note: `${compact(d.input)} / ${compact(d.output)}`, tip: `${t("input")} ${formatInt(d.input)}\n${t("output")} ${formatInt(d.output)}` },
      { label: t("cost"), value: formatCost(d.cost), note: d.requests > 0 && t("perRequest", { n: formatCost(d.cost / d.requests) }) },
      { label: t("requests"), value: formatInt(d.requests), note: count(d.sessions, "sessionsOf", "sessionOne") },
      { label: t("active"), value: duration(d.busyMs), note: d.firstMs && t("first", { day: dayName(dayKeyAt(d.firstMs)) }), tip: t("activeTip") },
      { label: t("cacheHit"), value: hitOf(d), note: t("perRequest", { n: compact(d.avgTokensPerReq) }), tip: t("perRequestTokens") },
    ]),
      d.series.total > 0 && [stackedBars(d.series, { metric, field: field === "agent" ? "model" : "agent", height: 120 }), legend(field === "agent" ? "model" : "agent", d.series.items)],
      h("div", { class: "group" }, h("h3", null, t("composition")), composition(d)),
      d.rollupTokens > 0 && h("p", { class: "small dim" }, t("imported", { n: compact(d.rollupTokens) }))),
    card({}, h("div", { class: "halves" }, sections)),
  ];
}

const devicesTag = (machines) => machines.length > 1 && h("div", { class: "keys" }, machines.map((m) => h("span", { class: "tag" }, nameOf("device", m ?? THIS_COMPUTER))));

export function agentsPage({ list, detail, series, total, metric }) {
  const { ui } = app;
  const pick = (agent) => { ui.agent = agent; ui.sessionsOf.project = null; app.render(); };
  return [
    card({ title: t("agentTrend"), sub: amount(total, metric) }, stackedAreas(series, { metric, field: "agent" }),
      // The chart's legend, and the choice of whom the rest is about.
      h("div", { class: "choices" }, list.map((a) => h("button", { class: a.id === detail.id ? "on" : null, "aria-pressed": String(a.id === detail.id), onclick: () => pick(a.id) },
        h("span", { class: "line small" }, mark("agent", a.id), h("span", { class: "cut" }, nameOf("agent", a.id))),
        h("span", { class: "line" }, h("b", null, figure(a.value, metric)), h("span", { class: "small dim" }, percent(a.share))))))),
    detailCards("agent", detail, {
      name: nameOf("agent", detail.id), side: devicesTag(detail.machines),
      sub: [count(detail.projectCount, "projectsOf", "projectOne"), count(detail.modelCount, "modelsOf", "modelOne"), detail.lastMs && t("lastActive", { time: ago(detail.lastMs) })].filter(Boolean).join(" · "),
      sections: [
        parts("agent", t("topProjects"), "project", detail.projects, metric, openProject), parts("agent", t("modelsUsed"), "model", detail.models, metric),
        h("div", { class: "wide" }, sessions(detail, "project", openProject)),
      ],
    }, metric),
  ];
}

export function projectsPage({ list, detail, series, total, metric, unknownTokens }) {
  const { ui } = app;
  const pick = (project) => { ui.project = project; ui.sessionsOf.agent = null; app.render(); };
  const chosenAt = list.findIndex((p) => p.key === detail.key);
  const shown = shownOf("projects", list, Math.max(LISTED, chosenAt < 20 ? chosenAt + 1 : 0));
  return [
    card({ title: t("projectTrend"), sub: `${count(list.length, "projectsOf", "projectOne")} · ${amount(total, metric)}` },
      matrix(series, shown, {
        metric, field: "project", chosen: detail.key, onpick: pick,
        about: (p) => `${count(p.sessions, "sessionsOf", "sessionOne")} · ${t("lastActive", { time: ago(p.lastMs) })}\n${p.agents.map((id) => nameOf("agent", id)).join(", ")}`,
        foot: list.length > LISTED && more("projects", list.length),
      }),
      unknownTokens > 0 && h("p", { class: "small dim" }, t("noProjectNote", { n: compact(unknownTokens) }))),
    detailCards("project", detail, {
      name: nameOf("project", detail.key, detail.name), side: devicesTag(detail.machines),
      sub: h("span", { tip: detail.paths.join("\n") }, detail.paths[0], detail.paths.length > 1 && ` · ${t("mergedPaths", { n: detail.paths.length })}`),
      sections: [
        parts("project", t("agentsUsed"), "agent", detail.agents, metric, openAgent), parts("project", t("modelsUsed"), "model", detail.models, metric),
        h("div", { class: "wide" }, sessions(detail, "agent", openAgent)),
      ],
    }, metric),
  ];
}

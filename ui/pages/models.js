import { formatCost, formatInt, formatLatencyMs, formatTps } from "../../engine/stats/analytics.js";
import { amount, app, compact, count, duration, figure, nameOf, percent, t } from "../app.js";
import { legend, mark, sparkline, stackedBars } from "../charts.js";
import { card, h, more, shownOf } from "../dom.js";
import { changeOf } from "./overview.js";

const SHOWN = 10;

/** The table's columns: what each shows, sorts by and explains. */
const COLUMNS = [
  { id: "value", name: (metric) => t(metric), text: (m, metric) => figure(m.value, metric), by: (m) => m.value, strong: true },
  { id: "share", text: (m) => percent(m.share) },
  { id: "change", text: (m) => changeOf(m.change) ?? "—", by: (m) => m.change.pct ?? (m.change.kind === "new" ? Infinity : -Infinity), tip: (m, metric) => (m.change.kind === "none" ? t("noChange") : t("before", { value: amount(m.previous, metric) })) },
  { id: "requests", text: (m) => formatInt(m.requests), by: (m) => m.requests, except: "requests" },
  { id: "cost", text: (m) => (m.cost > 0 ? formatCost(m.cost) : "—"), by: (m) => m.cost, except: "cost" },
  { id: "perMillion", text: (m) => (m.perMillion > 0 ? formatCost(m.perMillion) : "—"), by: (m) => m.perMillion ?? 0, about: "perMillionTip" },
  { id: "input", text: (m) => compact(m.input), by: (m) => m.input },
  { id: "output", text: (m) => compact(m.output), by: (m) => m.output },
  { id: "cacheHit", text: (m) => (m.cacheHitRate == null ? "—" : percent(m.cacheHitRate)), by: (m) => m.cacheHitRate ?? -1 },
  {
    id: "ttft", text: (m) => formatLatencyMs(m.timing?.ttftP50Ms), by: (m) => -(m.timing?.ttftP50Ms ?? Infinity), about: "ttftTip",
    tip: ({ timing }) => timing?.ttftP50Ms && t("ttftDetail", { p50: formatLatencyMs(timing.ttftP50Ms), p95: formatLatencyMs(timing.ttftP95Ms), n: formatInt(timing.ttftSamples) }),
  },
  {
    id: "speed", text: (m) => formatTps(m.timing?.tokensPerSec, { estimated: m.timing?.tpsEstimated, short: true }), by: (m) => m.timing?.tokensPerSec ?? -1, about: "speedTip",
    tip: ({ timing }) => timing?.tokensPerSec && t("speedDetail", { out: compact(timing.tpsOutTokens), time: duration(timing.tpsDurationMs), n: formatInt(timing.tpsSamples) }),
  },
];

function rankingTable({ models, series, metric }) {
  const { ui } = app;
  const columns = COLUMNS.filter((c) => c.except !== metric);
  const sort = columns.find((c) => c.id === ui.sort && c.by) ?? COLUMNS[0];
  const sorted = [...models].sort((a, b) => sort.by(b) - sort.by(a) || a.rank - b.rank);
  const head = (c) => {
    const name = c.name?.(metric) ?? t(c.id);
    return h("th", { tip: c.about && t(c.about), "aria-sort": c === sort ? "descending" : null },
      c.by ? h("button", { class: c === sort ? "on" : null, "aria-label": t("sortBy", { name }), onclick: () => { ui.sort = c.id; app.render(); } }, name) : name);
  };
  return h("div", { class: "table", "data-keep": "ranking" }, h("table", null,
    h("thead", null, h("tr", null, h("th", null, t("model")), h("th", { tip: t("ownScale") }, t("trend")), columns.map(head), h("th", null, t("agents")))),
    h("tbody", null, shownOf("ranking", sorted, SHOWN).map((m, i) => {
      const name = nameOf("model", m.key);
      return h("tr", null,
        h("td", null, h("span", { class: "line" }, h("span", { class: "rank small dim" }, i + 1), mark("model", m.key, m.provider),
          h("button", { class: "cut name", tip: `${name}\n${m.name}`, "aria-label": t("open", { name }), onclick: () => { ui.filters = { ...ui.filters, model: m.key }; app.render({ top: true }); } }, name))),
        h("td", null, sparkline(series, m.key, { metric, field: "model" })),
        columns.map((c) => h("td", { class: c.strong ? "strong" : null, tip: c.tip?.(m, metric) || null }, c.text(m, metric))),
        h("td", null, h("span", { class: "marks" }, m.agents.slice(0, 3).map((id) => h("span", { tip: nameOf("agent", id) }, mark("agent", id))))));
    }))));
}

export function modelsPage(view) {
  const { series, metric, models, timing, totalSessions } = view;
  const sub = [count(models.length, "modelsOf", "modelOne"), count(totalSessions, "sessionsOf", "sessionOne"),
    timing?.ttftP50Ms && `${t("ttft")} ${formatLatencyMs(timing.ttftP50Ms)}`, timing?.tokensPerSec && formatTps(timing.tokensPerSec, { estimated: timing.tpsEstimated })].filter(Boolean).join(" · ");
  return [
    card({ title: t("modelTrend"), sub: amount(series.total, metric) }, stackedBars(series, { metric, field: "model" }), legend("model", series.items)),
    card({ title: t("ranking"), sub, kind: "flush" }, rankingTable(view), models.length > SHOWN && h("footer", null, more("ranking", models.length))),
  ];
}

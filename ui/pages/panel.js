// What opens from the tray: quotas, and one period in short.
import { formatCost, formatInt } from "../../engine/stats/analytics.js";
import { app, compact, nameOf, percent, t, today } from "../app.js";
import { figures, mark, stackedBars } from "../charts.js";
import { h, iconButton, segmented } from "../dom.js";
import { derivePage } from "../model.js";
import { quotaGlance } from "./quota.js";
import { syncStatus } from "./settings.js";

const TOP = 4;

export function panelPage() {
  const { ui } = app;
  const view = derivePage(app.data, { page: "models", period: ui.period, metric: "tokens", filters: {} }, today());
  const sum = (key) => view.models.reduce((total, m) => total + m[key], 0);
  const status = syncStatus();
  const open = (page) => app.shellCall("open_dashboard", { page });
  return [
    h("header", null, h("h1", null, "Usage Monitor"), h("span", { class: "space" }),
      iconButton("refresh", t("refresh"), app.refresh, { spinning: ui.busy.has("refresh") }), iconButton("models", t("dashboard"), () => open("overview")), iconButton("settings", t("settings"), () => open("settings"))),
    h("main", null,
      quotaGlance(),
      h("section", { class: "card" },
        segmented(t("period"), ui.period, ["day", "week", "month"].map((p) => [p, t(p)]), (period) => { ui.period = period; app.render(); }),
        figures([
          { label: t("tokens"), value: compact(sum("tokens")), tip: formatInt(sum("tokens")) }, { label: t("cost"), value: formatCost(sum("cost")) }, { label: t("requests"), value: formatInt(sum("requests")) },
        ]),
        !view.empty && [
          stackedBars(view.series, { metric: "tokens", field: "model", height: 84 }),
          h("div", { class: "list" }, view.models.slice(0, TOP).map((m) => h("div", null, mark("model", m.key, m.provider), h("span", { class: "cut name" }, nameOf("model", m.key)), h("b", null, compact(m.tokens)), h("span", { class: "share dim" }, percent(m.share))))),
        ])),
    h("footer", { class: "small dim" }, status.dot && h("i", { class: `dot ${status.dot}` }), h("span", { class: "cut" }, status.text)),
  ];
}

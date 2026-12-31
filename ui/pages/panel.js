// What opens from the menu bar or tray, laid out as Herdr's: a row of buttons
// around two tabs, the quotas, and the statistics of one period.
import { formatCost, formatInt } from "../../engine/stats/analytics.js";
import { ago, amount, app, colourOf, compact, figure, nameOf, percent, t, today } from "../app.js";
import { dot, stackedBars } from "../charts.js";
import { button, empty, h, icon, iconButton, logo, segmented } from "../dom.js";
import { THIS_COMPUTER, derivePage } from "../model.js";
import { cardsOf, meter } from "./quota.js";
import { savePrefs, switchAntigravity, syncStatus } from "./settings.js";

const MODELS = 4;

// ---- Quotas ----

const HARNESS = { claude: "claude", codex: "codex", agy: "antigravity" };

/** The subscription a card or one of its accounts stands for; none when it could be several. */
function planOf(card, account = null) {
  const own = app.data.plans.filter((plan) => plan.harness === HARNESS[card.id]);
  if (!account) return own.length === 1 ? own[0] : null;
  const label = account.label.toLowerCase();
  return own.find((plan) => plan.id.toLowerCase().endsWith(`:${label}`) || plan.label.toLowerCase() === label.split("@")[0]) ?? null;
}

const WEEK_MS = 7 * 86400_000;
/** How long ago something began, in weeks: to a tenth at first. */
function weeksSince(ms) {
  const weeks = (app.data.at - ms) / WEEK_MS;
  return weeks >= 10 ? Math.round(weeks) : Math.max(0.1, Math.round(weeks * 10) / 10);
}

/** What a subscription came to so far: how long it runs, all of it, this week and its fullest. */
function lifeOf(plan) {
  if (!plan?.life) return null;
  const { includeCache } = app.data.config;
  const tokens = (from, key, fresh) => compact(from[includeCache ? key : fresh] ?? 0);
  const week = plan.windows7d.find((w) => w.isCurrent);
  return h("div", { class: "life" }, [
    [t("subscribed"), plan.life.sinceMs ? t("weekCount", { n: weeksSince(plan.life.sinceMs) }) : "—"],
    [t("inAll"), tokens(plan.life, "tokens", "nonCacheTokens")],
    [t("current"), week ? tokens(week.actual, "tokens", "nonCacheTokens") : "—"],
    [t("peakWeek"), tokens(plan.life, "peakTokens", "peakNonCacheTokens")],
  ].map(([name, value]) => h("span", null, h("span", { class: "dim" }, name), h("b", null, value))));
}

function accountOf(card, account) {
  const busy = app.ui.busy.has("agy");
  return h("div", { class: "account" },
    h("div", { class: "line" }, dot(account.active ? "var(--accent)" : "var(--rest)"), h("span", { class: "cut name" }, account.label),
      account.active ? h("span", { class: "tag" }, t("activeAccount"))
        : card.canSwitch && button(t("agySwitch"), () => switchAntigravity(account.id), { kind: "small", disabled: busy, name: `${t("agySwitch")}: ${account.label}` })),
    account.problem ? h("p", { class: "small bad" }, account.problem) : account.meters.map(meter),
    lifeOf(planOf(card, account)));
}

/** A row for an account: its quotas, and on a click what it came to so far, or each of its sign-ins. */
function row(card) {
  const { ui } = app;
  const several = card.accounts.length > 0;
  const plan = several ? null : planOf(card);
  const more = several || plan?.life;
  const open = more && ui.panelOpen === card.id;
  const label = several ? card.accounts.find((a) => a.active)?.label : plan?.label;
  const head = [
    logo(app.logoUrl(card.logo)), h("b", null, card.name), label && h("span", { class: "cut small dim" }, label.split("@")[0]), several && icon("switch"), card.plan && h("span", { class: "tag" }, card.plan),
    h("span", { class: "space" }),
    card.balance ? h("b", null, card.balance)
      : h("span", { class: `small ${card.problem ? "bad cut" : "dim"}` }, card.problem ?? (card.loading ? t("readingNow") : t("updated", { time: ago(card.readAtMs) }))),
  ];
  const body = !(open && several) && card.meters.map(meter);
  return h("div", { class: `limit${open ? " open" : ""}${card.stale ? " stale" : ""}` },
    h(more ? "button" : "div", {
      class: "limit-row", "aria-expanded": more ? String(Boolean(open)) : null, "aria-label": more ? t("open", { name: card.name }) : null,
      onclick: more ? () => { ui.panelOpen = open ? null : card.id; app.render(); } : null,
    }, h("span", { class: "line" }, head), body),
    open && (several ? card.accounts.map((account) => accountOf(card, account)) : lifeOf(plan)));
}

function quotas() {
  const cards = cardsOf();
  const groups = [[t("accounts"), cards.filter((c) => !c.api)], [t("balances"), cards.filter((c) => c.api)]].filter(([, list]) => list.length);
  if (!groups.length) return empty(t("noQuota"), t("noQuotaDesc"), button(t("settings"), () => app.shellCall("open_dashboard", { page: "settings" })));
  return groups.map(([title, list]) => [h("h3", null, title), list.map(row)]);
}

// ---- Statistics ----

const PERIODS = ["all", "month", "week", "day"];
const METRICS = ["tokens", "requests", "cost"];

function statistics() {
  const { ui, data } = app;
  const { panelPeriod: period, panelMetric: metric } = data.prefs;
  const device = data.devices.length > 1 ? ui.panelDevice : null;
  const { series, models } = derivePage(data, { page: "models", period, metric, filters: device ? { device } : {}, limit: MODELS }, today());
  const sum = (key) => models.reduce((total, m) => total + (m[key] ?? 0), 0);
  const prompt = sum("input") + sum("cacheRead");
  const tile = (label, value, tip) => h("div", { tip }, h("span", { class: "tiny dim cut" }, label), h("b", null, value));
  const names = data.devices.map((d) => (d.local ? THIS_COMPUTER : d.name));
  return [
    segmented(t("period"), period, PERIODS.map((p) => [p, t(p)]), (panelPeriod) => savePrefs({ panelPeriod })),
    h("div", { class: "tiles" },
      tile(t("tokens"), compact(sum("tokens")), formatInt(sum("tokens"))), tile(t("requests"), compact(sum("requests")), formatInt(sum("requests"))),
      tile(t("cost"), formatCost(sum("cost"))), tile(t("cacheHit"), prompt > 0 ? percent(sum("cacheRead") / prompt) : "—")),
    h("section", { class: "card" },
      h("header", null, h("div", { class: "heads" }, h("h2", null, t("modelTrend")), h("p", { class: "tiny dim" }, amount(series.total, metric))),
        segmented(t("metric"), metric, METRICS.map((m) => [m, t(m)]), (panelMetric) => savePrefs({ panelMetric }))),
      series.total > 0
        ? h("div", { class: "chart" }, stackedBars(series, { metric, field: "model", height: "minmax(132px, 1fr)", dates: 4 }),
          h("div", { class: "inset tiny" }, series.items.map((item) => h("span", null,
            dot(colourOf("model", item.key)), h("span", { class: "cut" }, nameOf("model", item.key)), h("b", null, figure(item.total, metric))))))
        : empty(t("noMatch"), "")),
    names.length > 1 && segmented(t("device"), device ?? "", [["", t("every")], ...names.map((name) => [name, nameOf("device", name)])], (name) => { ui.panelDevice = name || null; app.render(); }),
  ];
}

// ---- The panel ----

export function panelPage() {
  const { ui } = app;
  const tab = ui.panelTab;
  const status = syncStatus();
  const open = (page) => () => app.shellCall("open_dashboard", { page });
  return [
    h("header", null,
      h("div", null, iconButton("power", t("quit"), () => app.shellCall("quit"))),
      segmented(t("pages"), tab, [["quota", t("quota")], ["statistics", t("statistics")]], (next) => { ui.panelTab = next; app.render({ top: true }); }),
      h("div", null, iconButton("refresh", t("refresh"), app.refresh, { spinning: ui.busy.has("refresh") }), iconButton("window", t("dashboard"), open("overview")), iconButton("gear", t("settings"), open("settings")))),
    h("main", null, h("div", { class: tab === "quota" ? "limits" : "statistics" }, tab === "quota" ? quotas() : statistics(),
      status.dot === "bad" && h("p", { class: "small bad" }, status.text))),
  ];
}

let quotaHeight = 0;
/** Tells the shell how tall the panel wants to be. Statistics are at least as tall as the quotas were, so that changing tabs moves nothing. */
export function fitPanel(root) {
  const main = root.querySelector("main");
  const page = main.firstElementChild;
  page.style.flex = "none"; // its own height, not the window's
  const height = Math.ceil(root.querySelector("header").offsetHeight + page.offsetHeight) + 2;
  page.style.flex = "";
  if (app.ui.panelTab === "quota") quotaHeight = height;
  app.shellCall("fit_panel", { height: Math.max(height, quotaHeight) });
}

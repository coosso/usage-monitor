// What opens from the menu bar or tray: two tabs, the quotas and the
// statistics of one period. The panel keeps its size from one to the other.
import { formatCost, formatInt } from "../../engine/stats/analytics.js";
import { ago, amount, app, compact, count, figure, nameOf, percent, reason, t, today } from "../app.js";
import { mark, stackedBars } from "../charts.js";
import { button, empty, h, icon, iconButton, pick, segmented } from "../dom.js";
import { THIS_COMPUTER, derivePage } from "../model.js";
import { accountBody, balanceRow, cardsOf, quotaHead } from "./quota.js";
import { savePrefs, switchAntigravity } from "./settings.js";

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
  ].map(([name, value]) => h("div", null, h("span", { class: "tiny dim" }, name), h("b", null, value))));
}

/** An account and its quotas; a click tells what it came to so far, or shows each of its sign-ins. */
function limit(card) {
  const { ui } = app;
  const several = card.accounts.length > 0;
  const plan = several ? null : planOf(card);
  const more = several || plan?.life;
  const open = Boolean(more) && ui.panelOpen === card.id;
  const flip = () => { ui.panelOpen = open ? null : card.id; app.render(); };
  const change = (account) => !account.active && card.canSwitch
    && button(t("agySwitch"), () => switchAntigravity(account.id), { kind: "small", disabled: ui.busy.has("agy"), name: `${t("agySwitch")}: ${account.label}` });
  return h("section", { class: `card limit${open ? " open" : ""}${card.stale || card.problem ? " stale" : ""}` },
    h(more ? "button" : "div", { class: "quota-head", "aria-expanded": more ? String(open) : null, "aria-label": more ? t("open", { name: card.name }) : null, onclick: more ? flip : null },
      quotaHead(card), more && icon("chevron")),
    accountBody(card, { all: open && several, extra: (account) => [change(account), lifeOf(planOf(card, account))] }),
    open && !several && lifeOf(plan));
}

function quotas() {
  const cards = cardsOf();
  const balances = cards.filter((c) => c.balance);
  if (!cards.length) return empty(t("noQuota"), t("noQuotaDesc"), button(t("settings"), () => app.shellCall("open_dashboard", { page: "settings" })));
  return [cards.filter((c) => !c.balance).map(limit), balances.length > 0 && h("section", { class: "card balances" }, balances.map(balanceRow))];
}

// ---- Statistics ----

const PERIODS = ["all", "month", "week", "day"];

function statistics() {
  const { ui, data } = app;
  const { panelPeriod: period, panelMetric: metric } = data.prefs;
  const device = data.devices.length > 1 ? ui.panelDevice : null;
  const { series, models } = derivePage(data, { page: "models", period, metric, filters: device ? { device } : {}, limit: MODELS }, today());
  const sum = (key) => models.reduce((total, m) => total + (m[key] ?? 0), 0);
  const prompt = sum("input") + sum("cacheRead");
  // The figures choose what the chart is of.
  const measure = (id, value) => h("button", { role: "radio", "aria-checked": String(id === metric), "aria-label": t(id), tip: amount(sum(id), id), onclick: () => savePrefs({ panelMetric: id }) },
    h("span", { class: "tiny dim cut" }, t(id)), h("b", null, value));
  const names = data.devices.map((d) => (d.local ? THIS_COMPUTER : d.name));
  return [
    h("div", { class: "scope" },
      segmented(t("period"), period, PERIODS.map((p) => [p, t(p)]), (panelPeriod) => savePrefs({ panelPeriod })),
      names.length > 1 && pick(t("device"), device ?? "", [["", t("alldevice")], ...names.map((name) => [name, nameOf("device", name)])], (name) => { ui.panelDevice = name || null; app.render(); }, { set: device != null })),
    h("section", { class: "card" },
      h("div", { class: "measures" },
        h("div", { role: "radiogroup", "aria-label": t("metric") }, measure("tokens", compact(sum("tokens"))), measure("cost", sum("cost") < 1000 ? formatCost(sum("cost")) : `$${formatInt(sum("cost"))}`), measure("requests", sum("requests") < 10000 ? formatInt(sum("requests")) : compact(sum("requests")))),
        h("div", null, h("span", { class: "tiny dim cut" }, t("cacheHit")), h("b", null, prompt > 0 ? percent(sum("cacheRead") / prompt) : "—"))),
      series.total > 0 ? [
        h("div", { class: "chart" }, stackedBars(series, { metric, field: "model", height: "minmax(140px, 1fr)", dates: 4 })),
        h("div", { class: "list" }, series.items.map((item) => h("div", null,
          mark("model", item.key), h("span", { class: "cut name" }, nameOf("model", item.key)), h("b", null, figure(item.total, metric)), h("span", { class: "share dim" }, percent(item.share))))),
      ] : empty(t("noMatch"), "")),
  ];
}

// ---- The panel ----

export function panelPage({ entering = false } = {}) {
  const { ui, data } = app;
  const tab = ui.panelTab;
  const open = (page) => () => app.shellCall("open_dashboard", { page });
  const { sync } = data;
  const synced = app.syncError ? h("button", { class: "cut bad", tip: reason(app.syncError), onclick: open("settings") }, t("syncFailed", { message: reason(app.syncError) }))
    : sync.enabled && sync.lastMs && h("span", { class: "cut" }, t("synced", { time: ago(sync.lastMs) }));
  return [
    h("header", null,
      segmented(t("pages"), tab, [["quota", t("quota")], ["statistics", t("statistics")]], (next) => { ui.panelTab = next; app.render({ top: true }); }),
      h("span", { class: "space" }),
      iconButton("window", t("dashboard"), open("overview")), iconButton("gear", t("settings"), open("settings"))),
    h("main", null, h("div", { class: `${tab === "quota" ? "limits" : "statistics"}${entering ? " enter" : ""}` }, tab === "quota" ? quotas() : statistics())),
    h("footer", null,
      h("button", { class: `link${ui.busy.has("refresh") ? " spin" : ""}`, tip: t("refresh"), "aria-label": t("refresh"), onclick: app.refresh },
        icon("refresh"), ui.busy.has("refresh") ? t("refreshing") : t("updated", { time: ago(data.at) })),
      h("span", { class: "space" }), synced),
  ];
}

/** Both tabs fit in this much on most computers, so changing between them moves nothing. */
const USUAL = 496;
let quotaHeight = USUAL;
/** Tells the shell how tall the panel wants to be. */
export function fitPanel(root) {
  const page = root.querySelector("main")?.firstElementChild;
  if (!page) return app.shellCall("fit_panel", { height: USUAL });
  page.style.flex = "none"; // its own height, not the window's
  const height = [root.querySelector("header"), page, root.querySelector("footer")].reduce((sum, part) => sum + part.offsetHeight, 2);
  page.style.flex = "";
  if (app.ui.panelTab === "quota") quotaHeight = Math.max(USUAL, height);
  return app.shellCall("fit_panel", { height: Math.max(height, quotaHeight) });
}

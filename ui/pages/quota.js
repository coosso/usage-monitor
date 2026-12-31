// Quotas: a card per account, and for each subscription its weeks, how much
// each could have held, and what it was spent on.
import { localizeWindowLabel } from "../../engine/shared/i18n.js";
import { effortColor, effortLabel, effortRank } from "../../engine/shared/effort.js";
import { quotaCards } from "../../engine/limits/lib/cards.js";
import { agentColor } from "../../engine/shared/chart.js";
import { formatCost } from "../../engine/stats/analytics.js";
import { baselineRuns, timelineMax } from "../../engine/stats/plan-chart-math.js";
import { comboShareRate, layoutVerticalNodes, pickTokens, prepareFlowData, solveLabelPositions, trueCacheHitRate } from "../../engine/stats/plan-flow-math.js";
import { ago, app, colourOf, compact, count, nameOf, nowSeconds, percent, run, shortDate, stamp, t, tone, until } from "../app.js";
import { dot, framed, mark } from "../charts.js";
import { button, card, empty, h, logo, pick, segmented, svg, tipOf } from "../dom.js";

// ---- Accounts ----

export const cardsOf = () => {
  const { prefs, quotas } = app.data;
  return quotaCards(quotas, nowSeconds(), { apiAccounts: prefs.apiAccounts, hidden: prefs.hiddenQuotas, shown: prefs.shownQuotas });
};

const shown = (used) => Math.round(app.data.prefs.quotaLeft ? 100 - used : used);

/** One window: when it resets, the part left or used, and a bar with a notch for its time. Only one that runs short has a colour. */
export function meter(m) {
  const left = app.data.prefs.quotaLeft;
  const name = localizeWindowLabel(m.name, app.lang);
  const row = (when, value) => h("div", { class: "line" }, h("span", { class: "cut" }, name), h("span", { class: "tiny dim cut" }, when), h("span", { class: "space" }), h("b", null, value));
  if (m.used == null) return h("div", { class: "meter" }, row(t("hasReset"), "—"), h("div", { class: "bar" }));
  const time = m.elapsed == null ? null : left ? 1 - m.elapsed : m.elapsed;
  const pace = m.pace && t({ fast: "paceFast", slow: "paceSlow", even: "paceEven" }[m.pace]);
  const about = [`${t(left ? "quotaLeft" : "quotaUsed")} ${shown(m.used)}%`, m.resetsAtMs && `${t("resetsIn", { time: until(m.resetsAtMs) })} (${stamp(m.resetsAtMs)})`, pace && t("paceTip", { pace, used: Math.round(m.used), time: Math.round(m.elapsed * 100) })];
  return h("div", { class: `meter ${m.level}`, tip: about.filter(Boolean).join("\n") },
    row(m.resetsAtMs ? t("resetsIn", { time: until(m.resetsAtMs) }) : "", `${shown(m.used)}%`),
    h("div", { class: "bar", role: "meter", "aria-label": name, "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(shown(m.used)) },
      h("i", { style: { width: `${shown(m.used)}%` } }), time != null && h("em", { style: { left: `${time * 100}%` } })));
}

const BALANCE = { accountBalance: "balance", quotaKeyBudget: "keyBudget", quotaKeyUsed: "keyUsed" };

/** An account's name and plan. When it was read is only said once that is a while ago. */
export const quotaHead = (c) => [
  logo(app.logoUrl(c.logo)), h("b", { class: "cut" }, c.name), c.plan && h("span", { class: "small dim cut" }, c.plan), h("span", { class: "space" }),
  c.loading ? h("span", { class: "tiny dim" }, t("readingNow")) : (c.stale || c.problem) && c.readAtMs && h("span", { class: "tiny dim", tip: t("stale") }, t("readAt", { time: ago(c.readAtMs) })),
];

/** An account's windows; with `all`, those of each of its sign-ins, and `extra` about each. */
export function accountBody(c, { all = false, extra = () => [] } = {}) {
  const problem = (text) => text && h("p", { class: "small bad" }, text);
  if (!all || !c.accounts.length) return [problem(c.problem), c.meters.map(meter)];
  return [problem(c.problem), c.accounts.map((a) => {
    const [action, more] = extra(a);
    return h("div", { class: "account" },
      h("div", { class: "line small" }, h("span", { class: "cut" }, a.label), a.active && h("span", { class: "tag" }, t("activeAccount")), h("span", { class: "space" }), action),
      a.problem ? problem(a.problem) : a.meters.map(meter), more);
  })];
}

export const balanceRow = (c) => h("div", { class: "balance", tip: t(BALANCE[c.balanceKind] ?? "balance") }, logo(app.logoUrl(c.logo)), h("span", { class: "cut" }, c.name), h("b", null, c.balance));

/** Every account in one card: a column each, and one for the balances. */
export function quotaCard({ all = false } = {}) {
  const cards = cardsOf();
  const balances = cards.filter((c) => c.balance);
  return cards.length > 0 && card({}, h("div", { class: "columns" },
    cards.filter((c) => !c.balance).map((c) => h("div", { class: `quota${c.stale || c.problem ? " stale" : ""}` }, h("div", { class: "quota-head" }, quotaHead(c)), accountBody(c, { all }))),
    balances.length > 0 && h("div", { class: "quota" }, h("div", { class: "quota-head dim" }, t("balances")), balances.map(balanceRow))));
}

// ---- Weeks ----

const accentOf = (account) => tone(agentColor(account.harness));
const rangeOf = (cycle) => `${shortDate(cycle.startMs)} – ${shortDate(cycle.endMs)}`;
const usedOf = (cycle) => (cycle.exhausted ? 100 : cycle.peakPercent);
const HEIGHT = 180;

function weeksChart(account, chosen) {
  const includeCache = app.data.config.includeCache;
  const tokens = (some) => (some ? pickTokens(some, includeCache) : null);
  const bars = account.windows7d.map((week, index) => ({
    index, week, plan: week.plan, actual: tokens(week.actual), est: tokens(week.estimatedFull), baseline: tokens(week.planFull),
  })).reverse();
  const top = timelineMax(bars) * 1.12;
  const accent = accentOf(account);
  const height = (value) => `${Math.min(100, (value / top) * 100)}%`;
  const columns = bars.map(({ index, week, actual, est }) => {
    const used = usedOf(week);
    const more = !week.exhausted && est != null && est > actual ? est : null;
    const about = tipOf([rangeOf(week), week.isCurrent && t("current"), account.severalPlans && week.plan].filter(Boolean).join(" · "), [
      { colour: accent, name: t("weekUsed"), value: `${compact(actual)} · ${used == null ? t("notRead") : `${Math.round(used)}%`}` },
      more && { colour: "var(--rest)", name: t("ifFull"), value: `${week.estimatedFull.rough ? "≈" : ""}${compact(more)}` },
      { name: t("cacheHit"), value: percent(trueCacheHitRate(week.actual)) },
      { name: t("cost"), value: formatCost(week.actual.cost ?? 0) },
    ].filter(Boolean), [week.fiveHourStats.cycleCount && t("fiveHours", { n: week.fiveHourStats.cycleCount }), week.estimatedFull?.rough && more && t("rough")].filter(Boolean).join(" · ") || null);
    return h("button", {
      class: index === chosen ? "on" : null, tip: about, "aria-label": rangeOf(week), "aria-pressed": String(index === chosen),
      onclick: () => { app.ui.week = index; app.ui.planTab = "current"; app.render(); },
    },
      h("span", { class: "week" },
        more && h("i", { class: `estimate${more > top ? " off" : ""}`, style: { height: height(more) } }),
        h("i", { style: { height: height(actual), background: accent } }),
        used != null && h("span", { class: `tiny${week.exhausted ? " bad" : ""}`, style: { bottom: `calc(${height(Math.max(actual, more ?? 0))} + 3px)` } }, `${Math.round(used)}%`)));
  });
  const n = bars.length;
  const chart = framed([
    h("div", { class: "weeks" }, columns),
    baselineRuns(bars).filter((r) => r.value <= top).map((r) => h("div", {
      class: "reference", style: { left: `${(r.from / n) * 100}%`, width: `${((r.to - r.from) / n) * 100}%`, bottom: height(r.value) },
    })),
  ], {
    top, metric: "tokens", height: HEIGHT,
    below: h("div", { class: "week-names tiny" }, bars.map(({ index, week }) => h("span", { class: index === chosen ? null : "dim" }, week.isCurrent ? t("current") : shortDate(week.startMs)))),
  });
  return { chart, reference: bars.findLast((b) => b.baseline != null)?.baseline };
}

// ---- What a week was spent on ----

const effortTone = (effort) => tone(effortColor(effort));

/** A summary to choose from: tokens, how full it was, and the efforts they went to. */
function summaryCard(id, title, view, on) {
  const includeCache = app.data.config.includeCache;
  const tokens = pickTokens(view.actual, includeCache);
  const used = usedOf(view);
  const top = view.primaryBenchmark;
  const share = comboShareRate(top, view.actual, includeCache);
  const efforts = view.efforts.map((e) => ({ effort: e.effort, value: pickTokens(e, includeCache) })).filter((e) => e.value > 0).sort((a, b) => effortRank(a.effort) - effortRank(b.effort));
  return h("button", { class: `summary${on ? " on" : ""}`, "aria-pressed": String(on), onclick: () => { app.ui.planTab = id; app.render(); } },
    h("span", { class: "line small" }, h("span", { class: "dim cut" }, title), used != null && h("span", { class: view.exhausted ? "bad" : "" }, `${Math.round(used)}%`)),
    h("b", null, compact(tokens)),
    h("span", { class: "ribbon" }, h("span", { class: "efforts", style: { width: `${used ?? 100}%` } }, efforts.map((e) => h("i", { style: { flexGrow: e.value, background: effortTone(e.effort) } })))),
    h("span", { class: "small dim cut" }, view.mode === "avg_actual" ? count(view.sampleCount, "weekCount", "weekCount") : rangeOf(view), view.actual.cost > 0 && ` · ${formatCost(view.actual.cost)}`),
    top && h("span", { class: "small dim cut" }, `${nameOf("model", top.model)} ${effortLabel(top.effort)}${share != null ? ` · ${percent(share)}` : ""}`));
}

const ROW = 38;
/** Which model at which effort: a band for each pair, as wide as its tokens. */
function flow(view) {
  const { keptModels, effortNodes, links, keptTotal, minorItems } = prepareFlowData(view, app.data.config.includeCache);
  if (!keptModels.length) return empty(t("noMatch"), "");
  const nodes = (list, key, value) => layoutVerticalNodes(list.map((data) => ({ key: data[key], val: data[value], data })), keptTotal, list.length > 4 ? 3 : 5);
  const left = nodes(keptModels, "model", "keptTokens");
  const right = nodes(effortNodes, "effort", "tokens");
  const height = Math.max(330, Math.max(left.length, right.length) * (ROW + 6));
  const [leftAt, rightAt] = [left, right].map((list) => solveLabelPositions(list, height, ROW, 4));
  const [byModel, byEffort] = [left, right].map((list) => new Map(list.map((node, i) => [node.key, { ...node, i }])));
  const y = (v) => v.toFixed(2);
  const bands = [...links].sort((a, b) => byModel.get(a.model).i - byModel.get(b.model).i || byEffort.get(a.effort).i - byEffort.get(b.effort).i).map((link, i) => {
    const [from, to] = [byModel.get(link.model), byEffort.get(link.effort)];
    const [y0, y2] = [from.cursor, to.cursor];
    const y1 = from.cursor += (link.tokens / from.val) * from.h;
    const y3 = to.cursor += (link.tokens / to.val) * to.h;
    return `<linearGradient id="flow${i}"><stop offset="0" style="stop-color:${colourOf("model", link.model)};stop-opacity:.28"/><stop offset="1" style="stop-color:${effortTone(link.effort)};stop-opacity:.5"/></linearGradient>`
      + `<path fill="url(#flow${i})" d="M2,${y(y0)}C46,${y(y0)} 54,${y(y2)} 98,${y(y2)}L98,${y(y3)}C54,${y(y3)} 46,${y(y1)} 2,${y(y1)}Z"/>`;
  });
  const ends = (list, x, colour) => list.map((node) => `<rect x="${x}" width="2" y="${y(node.y0)}" height="${y(node.h)}" style="fill:${colour(node.key)}"/>`);
  const label = (node, top, { name, lead, note }) => h("div", {
    style: { top: `${top}px` }, tip: tipOf(name, [
      { name: t("tokens"), value: `${compact(node.val)} · ${percent(node.data.share)}` }, { name: t("requests"), value: String(node.data.requests) }, { name: t("cacheHit"), value: percent(trueCacheHitRate(node.data)) },
    ]),
  }, h("span", { class: "line" }, lead, h("span", { class: "cut name" }, name), h("span", null, percent(node.data.share))), h("span", { class: "line small dim" }, h("span", null, compact(node.val)), h("span", null, note)));
  return [
    h("div", { class: "flow", style: { height: `${height}px` } },
      h("div", { class: "labels" }, left.map((node, i) => {
        return label(node, leftAt[i], { name: nameOf("model", node.key), lead: mark("model", node.key), note: count(node.data.requests, "requestsOf", "requestOne") });
      })),
      svg(`<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${bands.join("")}${ends(left, 0, (key) => colourOf("model", key)).join("")}${ends(right, 98, effortTone).join("")}</svg>`),
      h("div", { class: "labels" }, right.map((node, i) => {
        const { reasoning, output } = node.data;
        return label(node, rightAt[i], { name: effortLabel(node.key), lead: dot(effortTone(node.key)), note: output > 0 && reasoning / output >= 0.05 ? t("thinking", { n: percent(reasoning / output) }) : t("hit", { n: percent(trueCacheHitRate(node.data)) }) });
      }))),
    minorItems.length > 0 && h("p", { class: "small dim cut" }, t("minor", { names: minorItems.map((m) => `${nameOf("model", m.model)}${m.effort ? ` ${effortLabel(m.effort)}` : ""}`).join(", ") })),
  ];
}

function planCards(account) {
  const { ui } = app;
  const current = Math.max(0, account.windows7d.findIndex((w) => w.isCurrent));
  const index = ui.week != null && account.windows7d[ui.week] ? ui.week : current;
  const week = account.windows7d[index];
  const { peakFull, avgActual } = account.summaryViews;
  const views = [["current", index === current ? t("current") : t("chosen"), week], ["average", t("average"), avgActual], ["best", t("best"), peakFull]].filter(([, , view]) => view);
  const [tab, , view] = views.find(([id]) => id === ui.planTab) ?? views[0];
  const combo = view.baseline && `${nameOf("model", view.baseline.model)} ${effortLabel(view.baseline.effort)}`;
  const { chart, reference } = weeksChart(account, tab === "current" ? index : null);
  const markable = app.shell.live && tab === "current" && (week.manualExhausted || (week.telemetry !== "measured" && !week.exhausted));
  const markFull = () => run("mark", async () => {
    await app.job("mark-exhausted", { accountId: account.id, harness: account.harness, poolId: account.poolId, resetsAtMs: week.endMs, exhausted: !week.manualExhausted });
    await app.reload();
  });
  return [
    card({
      title: t("plans"), sub: t("weeksHint"),
      side: h("div", { class: "keys" },
        h("span", null, dot(accentOf(account)), t("weekUsed")), h("span", null, h("i", { class: "dot estimate" }), t("ifFull")),
        reference && h("span", { tip: t("referenceTip") }, h("i", { class: "dash" }), `${t("reference")} ${compact(reference)}`),
        h("span", { class: "dim", tip: t("samplesTip") }, t("samples", { n: account.samples }))),
    }, chart),
    card({
      title: t("spentOn"), sub: tab === "average" ? t("average") : rangeOf(view),
      side: h("div", { class: "keys" },
        h("span", { class: "dim" }, t("perDay", { n: compact(pickTokens(view.actual, app.data.config.includeCache) / 7) })),
        combo && Number.isFinite(view.mixRate) && h("span", { class: "tag", tip: t("rateTip", { combo }) }, t("rate", { n: `${view.mixRate.toFixed(2)}×` })),
        markable && button(week.manualExhausted ? t("unmarkFull") : t("markFull"), markFull, { kind: "small", tip: t("markTip"), disabled: ui.busy.has("mark") })),
    }, h("div", { class: "plan" }, h("div", { class: "summaries" }, views.map(([id, title, v]) => summaryCard(id, title, v, id === tab))), h("div", null, flow(view)))),
  ];
}

export function quotaPage() {
  const { plans } = app.data;
  const accounts = quotaCard({ all: true });
  const account = plans.find((p) => p.id === app.ui.plan) ?? plans[0];
  const choose = (id) => { Object.assign(app.ui, { plan: id, week: null, planTab: "current" }); app.render(); };
  const options = plans.map((p) => [p.id, plans.some((o) => o !== p && o.name === p.name) ? `${p.name} · ${p.label}` : p.name]);
  return [
    accounts || (!account && card({}, empty(t("noQuota"), t("noQuotaDesc")))),
    plans.length > 1 && h("div", { class: "toolbar" }, plans.length <= 4 ? segmented(t("accounts"), account.id, options, choose) : pick(t("accounts"), account.id, options, choose)),
    account && planCards(account),
  ];
}

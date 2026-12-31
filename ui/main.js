// The window: its frame, what is on it, and when it looks for something new.
import { setZoneTable } from "../engine/stats/analytics.js";
import { ago, app, nameOf, run, setLanguage, t, today } from "./app.js";
import { job, listen, shellCall, tick } from "./bridge.js";
import { button, card, empty, h, icon, iconButton, pick, segmented, watchTooltips } from "./dom.js";
import { METRICS, PAGE_FILTERS, PERIODS, derivePage, filterOptions, keptFilters } from "./model.js";
import { modelsPage } from "./pages/models.js";
import { overviewPage } from "./pages/overview.js";
import { fitPanel, panelPage } from "./pages/panel.js";
import { quotaCard, quotaPage } from "./pages/quota.js";
import { settingsPage, syncStatus } from "./pages/settings.js";
import { agentsPage, projectsPage } from "./pages/workspace.js";

const { ui } = app;
const root = document.getElementById("app");
const isPanel = new URLSearchParams(location.search).get("view") === "panel";
const report = window.__USAGE_MONITOR_REPORT__; // set in an exported page
document.documentElement.classList.toggle("panel", isPanel);

const PAGES = { overview: overviewPage, models: modelsPage, agents: agentsPage, projects: projectsPage };
const NAV = ["overview", "quota", "models", "agents", "projects"];

// ---- Data ----

/** Takes a new answer, or only the times of one that says nothing changed. */
function take(view) {
  if (view.unchanged) Object.assign(app.data, { at: view.at, quotas: view.quotas, sync: view.sync });
  else {
    app.data = view;
    setZoneTable(view.zone.table);
    ui.filters = keptFilters(view.rows, ui.filters);
    setLanguage(report?.lang ?? view.prefs.language);
    app.applyTheme();
  }
  app.error = null;
}

let reading = null;
/** Reads the engine's data; asked for while reading, it is read once more after. */
async function read() {
  if (reading) return (reading.again ??= reading.now.then(read));
  const mine = { now: null, again: null };
  mine.now = job("view", { known: app.data?.stamp ?? null }).then(take, (error) => { app.error = error.message; });
  reading = mine;
  await mine.now;
  reading = null;
  app.render({ soft: true });
  return mine.again;
}

/** After a change: `tray` when the tray may show it, `force` to read all quotas anew. */
app.reload = async ({ tray = false, force = false } = {}) => {
  if (tray || force) heard(await tick({ open: true, force }));
  await read();
};
app.refresh = () => run("refresh", () => app.reload({ force: true }));

function heard({ syncError }) {
  app.syncError = syncError;
}

let beatAt = 0;
/** While the window is in sight, new use is looked for at the chosen interval. */
async function beat() {
  if (document.hidden || !app.data || Date.now() - beatAt < app.data.config.refreshSeconds * 1000) return;
  beatAt = Date.now();
  try {
    await app.reload({ tray: true });
  } catch (error) {
    app.error = error.message;
    app.render({ soft: true });
  }
}

// ---- Frame ----

app.applyTheme = () => {
  const theme = report?.theme ?? app.data?.prefs.theme ?? "auto";
  document.documentElement.style.colorScheme = theme === "auto" ? "light dark" : theme;
};

const go = (page) => { ui.page = page; ui.note = null; app.render({ top: true }); };

function sidebar() {
  const status = report ? null : syncStatus();
  const link = (page) => h("button", { class: ui.page === page ? "on" : null, "aria-current": ui.page === page ? "page" : null, onclick: () => go(page) }, icon(page), t(page));
  return h("nav", { "data-tauri-drag-region": true },
    h("h1", { "data-tauri-drag-region": true }, "Usage Monitor"), NAV.map(link), h("span", { class: "space", "data-tauri-drag-region": true }),
    report ? h("p", { class: "small dim" }, t("snapshot", { time: new Date(app.data.at).toLocaleString(app.lang === "zh" ? "zh-CN" : "en") })) : [
      h("div", { class: "status small dim", tip: app.data.sync.url ? status.text : null }, h("i", { class: `dot ${app.error ? "bad" : status.dot}` }), h("span", { class: "cut" }, app.error || (app.data.sync.url ? status.text : t("updated", { time: ago(app.data.at) })))),
      link("settings"),
    ]);
}

function toolbar() {
  const filters = PAGE_FILTERS[ui.page];
  if (!filters) return null;
  const { data } = app;
  const metrics = METRICS.filter((m) => ui.page !== "models" || m !== "active");
  const used = Object.fromEntries(filters.filter((f) => ui.filters[f] != null).map((f) => [f, ui.filters[f]]));
  const selects = filters.filter((f) => f !== "device" || data.devices.length > 1).map((f) => {
    const options = filterOptions(data.rows, f, used, data.config.includeCache);
    return pick(t(f), ui.filters[f] ?? "", [["", t(`all${f}`)], ...options.map((o) => [o.key, nameOf(f, o.key, o.name)])], (key) => {
      ui.filters = { ...ui.filters, [f]: key || undefined };
      app.render();
    }, { set: ui.filters[f] != null });
  });
  return h("div", { class: "toolbar" },
    segmented(t("period"), ui.period, PERIODS.map((p) => [p, t(p)]), (period) => { ui.period = period; app.render(); }),
    selects, Object.keys(used).length > 0 && h("button", { class: "link", onclick: () => { for (const f of filters) delete ui.filters[f]; app.render(); } }, t("clear")),
    h("span", { class: "space" }),
    segmented(t("metric"), metrics.includes(ui.metric) ? ui.metric : "tokens", metrics.map((m) => [m, t(m)]), (metric) => { ui.metric = metric; app.render(); }));
}

let derived = { of: null };
/** What the page draws; hovering and scrolling don't work it out again. */
function viewOf() {
  const of = JSON.stringify([app.data.stamp, today(), ui.page, ui.period, ui.metric, ui.filters, ui.heatMode, ui.day, ui.agent, ui.project]);
  if (derived.of !== of) derived = { of, view: derivePage(app.data, ui, today()) };
  return derived.view;
}

function body() {
  if (ui.page === "quota") return quotaPage();
  if (ui.page === "settings") return settingsPage();
  const view = viewOf();
  if (app.data.rows.length === 0) return [ui.page === "overview" && quotaCard(), card({}, empty(t("noData"), t("noDataDesc")))];
  if (view.empty || view.list?.length === 0) return card({}, empty(t("noMatch"), t("noMatchDesc")));
  return PAGES[ui.page](view);
}

const waiting = () => h("div", { class: "waiting" }, app.error ? empty(t("failed"), app.error, button(t("retry"), start)) : empty(t("loading"), ""));

let missed = false;
let pressed = false;
let hideTip = () => {};
/** Draws the window. `top` goes to its start; `soft` waits while something is being typed, picked or pressed. */
app.render = ({ top = false, soft = false, enter = top } = {}) => {
  const active = document.activeElement;
  if (soft && (pressed || (root.contains(active) && active.matches("input, select, textarea")))) {
    missed = true;
    return;
  }
  missed = false;
  const kept = new Map([...root.querySelectorAll("[data-keep]")].map((el) => [el.dataset.keep, el.scrollLeft]));
  const at = root.querySelector("main")?.scrollTop ?? 0;
  const focused = root.contains(active) ? active.getAttribute("aria-label") || active.textContent : null;
  const caret = active?.selectionStart;
  if (!app.data) root.replaceChildren(waiting());
  else if (isPanel) root.replaceChildren(...panelPage({ entering: enter }));
  else {
    root.replaceChildren(sidebar(), h("main", null,
      h("header", { "data-tauri-drag-region": true }, h("h1", { "data-tauri-drag-region": true }, t(ui.page)), h("span", { class: "space", "data-tauri-drag-region": true }),
        !report && ui.page !== "settings" && iconButton("refresh", ui.busy.has("refresh") ? t("refreshing") : t("refresh"), app.refresh, { spinning: ui.busy.has("refresh") })),
      toolbar(), h("div", { class: `page${enter ? " enter" : ""}` }, [body()].flat(Infinity).filter(Boolean))));
  }
  if (isPanel && (app.data || app.error)) fitPanel(root);
  hideTip();
  const main = root.querySelector("main");
  if (main) main.scrollTop = top ? 0 : at;
  for (const el of root.querySelectorAll("[data-keep]")) el.scrollLeft = kept.get(el.dataset.keep) ?? 0;
  if (focused && !top) {
    const again = [...root.querySelectorAll("button, select, input, textarea")].find((el) => (el.getAttribute("aria-label") || el.textContent) === focused);
    again?.focus({ preventScroll: true });
    if (caret != null && again?.type !== "email") try { again.setSelectionRange(caret, caret); } catch { /* not a text field */ }
  }
};
const catchUp = () => setTimeout(() => { if (missed) app.render({ soft: true }); }, 0);
root.addEventListener("focusout", catchUp);
// A button drawn anew between press and release would miss its click.
addEventListener("pointerdown", () => { pressed = true; }, true);
for (const over of ["pointerup", "pointercancel"]) addEventListener(over, () => { pressed = false; catchUp(); }, true);
root.addEventListener("change", (event) => { if (event.target.matches("select")) event.target.blur(); });
addEventListener("keydown", (event) => {
  if (event.key === "Escape" && isPanel) shellCall("hide_panel");
  if ((event.metaKey || event.ctrlKey) && event.key === "," && !isPanel) go("settings");
});

// ---- Start ----

async function start() {
  app.error = null;
  app.render();
  if (!app.data) {
    const { view } = await job("cached-view").catch(() => ({ view: null }));
    if (view) take(view);
    app.render();
  }
  beatAt = Date.now();
  await read();
  await app.reload({ tray: true }).catch((error) => { app.error = error.message; });
}

hideTip = watchTooltips(document.getElementById("tip"));
setLanguage("auto");
if (report) {
  Object.assign(app.shell, { live: false });
  app.logoUrl = (file) => report.logos[file];
  take(report.data);
  app.render();
} else {
  listen({
    ticked: (answer) => { heard(answer); if (!document.hidden && app.data) read(); },
    page: (page) => { if (app.data) go(page); else ui.page = page; },
  });
  Object.assign(app.shell, await shellCall("shell_info"));
  document.documentElement.dataset.platform = app.shell.platform;
  ui.page = new URLSearchParams(location.search).get("page") || "overview";
  start();
  setInterval(beat, 5000);
  setInterval(() => app.data && app.render({ soft: true }), 60000); // "3 min ago" moves on
  document.addEventListener("visibilitychange", () => {
    // Each time it opens, the panel starts with the quotas.
    if (isPanel && document.hidden) {
      Object.assign(ui, { panelTab: "quota", panelOpen: null });
      app.render({ top: true, enter: false });
    }
    beat();
  });
}

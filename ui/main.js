// The window: its frame, what is on it, and when it looks for something new.
import { setZoneTable } from "../engine/stats/analytics.js";
import { ago, app, nameOf, run, setLanguage, t, today } from "./app.js";
import { job, listen, shellCall, tick } from "./bridge.js";
import { button, card, empty, h, icon, iconButton, pick, segmented, watchTooltips } from "./dom.js";
import { METRICS, PAGE_FILTERS, PERIODS, derivePage, filterOptions, keptFilters } from "./model.js";
import { modelsPage } from "./pages/models.js";
import { overviewPage } from "./pages/overview.js";
import { fitPanel, panelPage } from "./pages/panel.js";
import { quotaPage } from "./pages/quota.js";
import { settingsPage, syncStatus } from "./pages/settings.js";
import { agentsPage, projectsPage } from "./pages/workspace.js";

const { ui } = app;
const root = document.getElementById("app");
const isPanel = new URLSearchParams(location.search).get("view") === "panel";
const report = window.__USAGE_MONITOR_REPORT__; // set in an exported page
document.documentElement.classList.toggle("panel", isPanel);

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

// ---- The dashboard: its parts one below the other, and the settings on a page of their own ----

const PARTS = { overview: overviewPage, quota: quotaPage, models: modelsPage, agents: agentsPage, projects: projectsPage };
/** The parts there are; without any usage most would have nothing to say. */
const partsNow = () => (app.data.rows.length ? Object.keys(PARTS) : ["overview", "quota"]);

app.applyTheme = () => {
  const theme = report?.theme ?? app.data?.prefs.theme ?? "auto";
  document.documentElement.style.colorScheme = theme === "auto" ? "light dark" : theme;
};

const derived = new Map();
/** What a part draws, worked out again only when something it depends on changed. */
function viewOf(page) {
  const own = { overview: [ui.heatMode, ui.day], agents: [ui.agent], projects: [ui.project] }[page];
  const of = JSON.stringify([app.data.stamp, today(), ui.period, ui.metric, PAGE_FILTERS[page].map((f) => ui.filters[f]), own]);
  if (derived.get(page)?.of !== of) derived.set(page, { of, view: derivePage(app.data, { ...ui, page }, today()) });
  return derived.get(page).view;
}

/** The choices of `fields`, each with only what the others leave to choose from. */
function filters(page, fields) {
  const { data } = app;
  const used = Object.fromEntries(PAGE_FILTERS[page].filter((f) => ui.filters[f] != null).map((f) => [f, ui.filters[f]]));
  const choose = (change) => { ui.filters = { ...ui.filters, ...change }; app.render(); };
  return [
    fields.map((f) => {
      const options = filterOptions(data.rows, f, used, data.config.includeCache);
      return pick(t(f), ui.filters[f] ?? "", [["", t(`all${f}`)], ...options.map((o) => [o.key, nameOf(f, o.key, o.name)])], (key) => choose({ [f]: key || undefined }), { set: ui.filters[f] != null });
    }),
    fields.some((f) => ui.filters[f] != null) && h("button", { class: "link", onclick: () => choose(Object.fromEntries(fields.map((f) => [f, undefined]))) }, t("clear")),
  ];
}

/** What holds for every part, always in sight. */
function toolbar() {
  const settings = ui.page === "settings";
  return h("div", { class: "toolbar", "data-tauri-drag-region": true },
    settings ? h("h1", { "data-tauri-drag-region": true }, t("settings")) : [
      segmented(t("period"), ui.period, PERIODS.map((p) => [p, t(p)]), (period) => { ui.period = period; app.render(); }),
      app.data.devices.length > 1 && filters("overview", ["device"]),
    ],
    h("span", { class: "space", "data-tauri-drag-region": true }),
    !settings && [
      segmented(t("metric"), ui.metric, METRICS.map((m) => [m, t(m)]), (metric) => { ui.metric = metric; app.render(); }),
      !report && iconButton("refresh", ui.busy.has("refresh") ? t("refreshing") : t("refresh"), app.refresh, { spinning: ui.busy.has("refresh") }),
    ]);
}

function part(page) {
  const own = (PAGE_FILTERS[page] ?? []).filter((f) => f !== "device");
  const body = () => {
    if (page === "quota") return quotaPage();
    if (!app.data.rows.length) return card({}, empty(t("noData"), t("noDataDesc")));
    const view = viewOf(page);
    return page !== "overview" && (view.empty || view.list?.length === 0) ? card({}, empty(t("noMatch"), t("noMatchDesc"))) : PARTS[page](view);
  };
  return h("section", { class: "part", "data-part": page, "aria-label": t(page) },
    h("header", null, h("h1", null, t(page)), h("span", { class: "space" }), own.length > 0 && app.data.rows.length > 0 && filters(page, own)), body());
}

function sidebar() {
  const status = report ? null : syncStatus();
  const link = (page) => h("button", { "data-to": page, onclick: () => app.show(page) }, icon(page), t(page));
  return [
    h("h1", { "data-tauri-drag-region": true }, "Usage Monitor"),
    h("div", { class: "links" }, h("i", { class: "here" }), partsNow().map(link)),
    h("span", { class: "space", "data-tauri-drag-region": true }),
    report ? h("p", { class: "small dim" }, t("snapshot", { time: new Date(app.data.at).toLocaleString(app.lang === "zh" ? "zh-CN" : "en") })) : [
      h("div", { class: "status small dim", tip: app.data.sync.url ? status.text : null }, h("i", { class: `dot ${app.error ? "bad" : status.dot}` }), h("span", { class: "cut" }, app.error || (app.data.sync.url ? status.text : t("updated", { time: ago(app.data.at) })))),
      link("settings"),
    ],
  ];
}

// ---- Going from part to part ----

/** The bar at the left and the pages at the right. They stay while what is on them is drawn anew, so that nothing stops a scroll. */
let frame = null;
/** Where a click is on its way to, `{ page, there }`; the parts it passes are not where it is. */
let goingTo = null;
let scrolling = null;

const partOf = (page) => frame.main.querySelector(`[data-part="${page}"]`);
/** How far below the toolbar a part begins. */
const below = (el) => el.getBoundingClientRect().top - frame.main.getBoundingClientRect().top - frame.main.firstElementChild.offsetHeight;

/** The part being looked at: the last that has come up to the upper third, or the last of all at the end. */
function partInView() {
  const { main } = frame;
  const all = [...main.querySelectorAll("[data-part]")];
  if (main.scrollTop > 0 && main.scrollTop + main.clientHeight >= main.scrollHeight - 2) return all.at(-1).dataset.part;
  return (all.findLast((el) => below(el) <= main.clientHeight / 3) ?? all[0]).dataset.part;
}

/** Marks a part at the left; the mark slides there. */
function point(page) {
  ui.page = page;
  const links = [...frame.nav.querySelectorAll("[data-to]")];
  for (const el of links) {
    el.classList.toggle("on", el.dataset.to === page);
    if (el.dataset.to === page) el.setAttribute("aria-current", "true");
    else el.removeAttribute("aria-current");
  }
  const mark = frame.nav.querySelector(".here");
  mark.hidden = page === "settings";
  if (page !== "settings") mark.style.transform = `translateY(${links.findIndex((el) => el.dataset.to === page) * 34}px)`;
}

function settle() {
  clearTimeout(scrolling);
  scrolling = setTimeout(() => {
    scrolling = null;
    if (goingTo?.there) goingTo = null;
    if (missed) app.render({ soft: true });
  }, 140);
}

function onscroll() {
  settle();
  if (ui.page !== "settings") point(goingTo?.page ?? partInView());
}

/** Scrolls to a part in under half a second, however far it is, unless the person scrolls meanwhile. */
function glide(page, calm) {
  const { main } = frame;
  const going = { page, there: false };
  const from = main.scrollTop;
  const end = () => (partOf(page).previousElementSibling ? Math.min(main.scrollTop + below(partOf(page)), main.scrollHeight - main.clientHeight) : 0);
  const lasts = calm ? 0 : Math.min(460, 220 + Math.abs(end() - from) * 0.08);
  const began = performance.now();
  const step = (now) => {
    if (goingTo !== going) return;
    const gone = lasts ? Math.min(1, Math.max(0, now - began) / lasts) : 1;
    const eased = gone < 0.5 ? 4 * gone ** 3 : 1 - (2 - 2 * gone) ** 3 / 2;
    main.scrollTop = from + (end() - from) * eased;
    settle();
    if (gone < 1) requestAnimationFrame(step);
    else going.there = true;
  };
  goingTo = going;
  point(page);
  step(began);
}

/** Goes to a part, or to the settings. */
app.show = (page) => {
  if (!frame) { ui.page = page; return; }
  const turning = page === "settings" || ui.page === "settings";
  if (turning) {
    if (page === ui.page) return;
    Object.assign(ui, { page, note: null });
    app.render({ top: true });
  }
  if (page === "settings") return;
  if (partOf(page)) glide(page, turning || matchMedia("(prefers-reduced-motion: reduce)").matches);
};

function drawDashboard({ top, enter }) {
  if (!frame) {
    frame = { nav: h("nav", { "data-tauri-drag-region": true }), main: h("main") };
    frame.main.addEventListener("scroll", onscroll, { passive: true });
    for (const by of ["wheel", "pointerdown"]) frame.main.addEventListener(by, () => { goingTo = null; }, { passive: true });
    root.replaceChildren(frame.nav, frame.main);
  }
  const { nav, main } = frame;
  // What is looked at stays where it is, whatever grows or shrinks above it.
  const seen = !top && partOf(ui.page);
  const at = seen ? below(seen) : 0;
  const fill = (el, ...children) => el.replaceChildren(...children.flat(Infinity).filter(Boolean));
  fill(nav, sidebar());
  fill(main, toolbar(), h("div", { class: `page${enter ? " enter" : ""}` }, ui.page === "settings" ? settingsPage() : partsNow().map(part)));
  point(ui.page);
  const now = seen && partOf(ui.page);
  if (top) main.scrollTop = 0;
  else if (now && Math.abs(below(now) - at) > 1) main.scrollTop += below(now) - at;
}

// ---- Drawing ----

const waiting = () => h("div", { class: "waiting" }, app.error ? empty(t("failed"), app.error, button(t("retry"), start)) : empty(t("loading"), ""));

let missed = false;
let pressed = false;
let hideTip = () => {};
const nameFor = (el) => el.getAttribute("aria-label") || el.textContent;
/** All that can have the focus under the same name as `name`: one thing can stand in several parts. */
const namesakes = (name) => [...root.querySelectorAll("button, select, input, textarea")].filter((el) => nameFor(el) === name);

/** Draws the window. `top` goes to its start; `soft` waits while something is being typed, picked, pressed or scrolled. */
app.render = ({ top = false, soft = false, enter = top } = {}) => {
  const active = document.activeElement;
  if (soft && (pressed || scrolling || (root.contains(active) && active.matches("input, select, textarea")))) {
    missed = true;
    return;
  }
  missed = false;
  const kept = new Map([...root.querySelectorAll("[data-keep]")].map((el) => [el.dataset.keep, el.scrollLeft]));
  const focused = root.contains(active) ? nameFor(active) : null;
  const which = focused ? namesakes(focused).indexOf(active) : -1;
  const caret = active?.selectionStart;
  if (!app.data) {
    frame = null;
    root.replaceChildren(waiting());
  } else if (isPanel) {
    const at = root.querySelector("main")?.scrollTop ?? 0;
    root.replaceChildren(...panelPage({ entering: enter }));
    root.querySelector("main").scrollTop = top ? 0 : at;
  } else drawDashboard({ top, enter });
  if (isPanel && (app.data || app.error)) fitPanel(root);
  hideTip();
  for (const el of root.querySelectorAll("[data-keep]")) el.scrollLeft = kept.get(el.dataset.keep) ?? 0;
  if (which >= 0 && !top) {
    const again = namesakes(focused)[which] ?? namesakes(focused)[0];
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
  if ((event.metaKey || event.ctrlKey) && event.key === "," && !isPanel && !report) app.show("settings");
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
    page: (page) => app.show(page),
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

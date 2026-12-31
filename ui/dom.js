// The pages' elements and controls.
import { app, t } from "./app.js";

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "class") el.className = value;
    else if (key === "style") Object.assign(el.style, value);
    // Words, or a function that makes a tooltip's content when it is needed.
    else if (key === "tip") { el.dataset.tip = typeof value === "function" ? "" : value; el.tipOf = value; }
    else if (key === "value") el.value = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat(Infinity).filter((child) => child != null && child !== false && child !== ""));
  return el;
}

/** Markup made here or read from the logos, never from the data. */
export function svg(markup) {
  const box = document.createElement("template");
  box.innerHTML = markup;
  return box.content.firstElementChild;
}

const ICONS = {
  overview: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  quota: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  models: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M8 17v-3"/><path d="M13 17V8"/><path d="M18 17v-6"/>',
  agents: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  projects: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  settings: '<path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  power: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>',
  window: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  switch: '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  next: '<path d="m9 18 6-6-6-6"/>',
};
export const icon = (name) => svg(`<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`);

/** A logo, drawn in the text's colour through its shape. */
export const logo = (url) => url && h("span", { class: "logo", style: { maskImage: `url("${url}")`, webkitMaskImage: `url("${url}")` } });

// ---- Controls ----

export const button = (label, onclick, { kind = "", disabled = false, tip = null, name = null } = {}) =>
  h("button", { class: `btn ${kind}`, onclick, disabled, tip, "aria-label": name }, label);
export const iconButton = (name, label, onclick, { spinning = false } = {}) =>
  h("button", { class: `icon-btn${spinning ? " spin" : ""}`, "aria-label": label, tip: label, onclick }, icon(name));

export function pick(label, value, options, onpick, { set = false } = {}) {
  const select = h("select", { "aria-label": label, onchange: () => onpick(select.value) },
    options.map(([key, name]) => h("option", { value: key, selected: key === value }, name)));
  return h("label", { class: `pick${set ? " set" : ""}` }, select, icon("chevron"));
}
export const toggle = (label, on, onflip, disabled = false) =>
  h("button", { class: "switch", role: "switch", "aria-checked": String(on), "aria-label": label, disabled, onclick: () => onflip(!on) }, h("i"));
export const segmented = (label, value, options, onpick) =>
  h("div", { class: "segmented", role: "radiogroup", "aria-label": label }, options.map(([key, name]) =>
    h("button", { role: "radio", "aria-checked": String(key === value), onclick: () => { if (key !== value) onpick(key); } }, name)));

// ---- Layout ----

/** A card with a heading; `side` is what stands at the heading's right. */
export const card = ({ title, sub = null, side = null, kind = "" }, ...body) => h("section", { class: `card ${kind}` },
  title && h("header", null, h("div", { class: "heads" }, h("h2", null, title), sub && h("span", { class: "small dim" }, sub)), side), body);
export const empty = (title, desc, action) => h("div", { class: "empty" }, h("b", null, title), h("p", { class: "dim" }, desc), action);

/** The button under a list that shows only its first rows. */
export const more = (key, total) => h("button", {
  class: "link", onclick: () => {
    if (!app.ui.all.delete(key)) app.ui.all.add(key);
    app.render();
  },
}, app.ui.all.has(key) ? t("showLess") : t("showAll", { count: total }));
export const shownOf = (key, list, limit) => (app.ui.all.has(key) ? list : list.slice(0, limit));

// ---- Tooltips ----

/** A tooltip's content: a heading, and a row for each part with its colour, name and figure. */
export const tipOf = (title, rows = [], note = null) => () => [
  h("div", { class: "title" }, title),
  rows.length > 0 && h("div", { class: "parts" }, rows.map(({ colour, name, value }) => [
    h("i", { style: colour ? { background: colour } : null }), h("span", { class: "cut" }, name), h("b", null, value),
  ])),
  note && h("div", { class: "note" }, note),
];

/** Tooltips come after a moment, and at once while going from one to the next. */
export function watchTooltips(tip) {
  let shown = null;
  let waiting = null;
  const hide = () => { clearTimeout(waiting); shown = null; tip.hidden = true; };
  const show = (anchor) => {
    if (anchor === shown) return;
    if (!anchor) { hide(); return; }
    clearTimeout(waiting);
    shown = anchor;
    if (tip.hidden) waiting = setTimeout(() => { if (anchor.isConnected) place(anchor); }, 160);
    else place(anchor);
  };
  const place = (anchor) => {
    const content = typeof anchor.tipOf === "function" ? anchor.tipOf() : [anchor.dataset.tip];
    tip.replaceChildren(...content.flat(Infinity).filter(Boolean));
    tip.hidden = false;
    const at = anchor.getBoundingClientRect();
    const { width, height } = tip.getBoundingClientRect();
    tip.style.left = `${Math.max(6, Math.min(innerWidth - width - 6, at.left + at.width / 2 - width / 2))}px`;
    tip.style.top = `${at.top - height - 8 < 6 ? Math.min(innerHeight - height - 6, at.bottom + 8) : at.top - height - 8}px`;
  };
  document.addEventListener("mousemove", (event) => show(event.target.closest?.("[data-tip]")));
  document.addEventListener("focusin", (event) => { if (event.target.matches?.(":focus-visible")) show(event.target.closest("[data-tip]")); });
  document.addEventListener("focusout", hide);
  document.documentElement.addEventListener("mouseleave", hide);
  document.addEventListener("scroll", hide, true);
  return hide;
}

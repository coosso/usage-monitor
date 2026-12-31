import { localizeWindowLabel } from "../../engine/shared/i18n.js";
import { PROVIDERS } from "../../engine/limits/providers/index.js";
import { formatInt } from "../../engine/stats/analytics.js";
import { ago, app, count, reason, run, setLanguage, t } from "../app.js";
import { button, card, h, icon, logo, pick, segmented, toggle } from "../dom.js";

const item = (title, desc, ...controls) => h("div", { class: "item" },
  h("div", { class: "text" }, h("div", null, title), desc && h("div", { class: "small dim" }, desc)), controls.length > 0 && h("div", { class: "line" }, controls));

/** What became of a button's work, beside it. */
function noteOf(key, words = null) {
  const { note, busy } = app.ui;
  if (busy.has(key)) return words && h("span", { class: "small dim" }, words);
  return note?.key === key && h("span", { class: `small ${note.bad ? "bad" : "dim"}`, role: "status" }, note.text);
}
const done = (key, text) => { app.ui.note = { key, text }; };

const save = (key, change) => run(key, async () => {
  await app.job("save-settings", change);
  await app.reload({ tray: Boolean(change.prefs) });
});
export const savePrefs = (prefs) => {
  Object.assign(app.data.prefs, prefs); // shown at once
  if (prefs.language) setLanguage(prefs.language);
  app.applyTheme();
  return save("prefs", { prefs });
};
const saveConfig = (config) => {
  Object.assign(app.data.config, config);
  return save("config", { config });
};

/** A field of a form kept in `app.ui[form]`, so that typing survives a redraw. */
const field = (form, key, props = {}, oninput = null) => h("input", {
  type: "text", spellcheck: "false", autocomplete: "off", "aria-label": t(key), value: app.ui[form][key] ?? "", ...props,
  oninput: (event) => { app.ui[form][key] = event.target.value; oninput?.(); },
});
const labelled = (name, control, desc = null) => h("label", { class: "field" }, h("span", { class: "small dim" }, name), control, typeof desc === "string" ? h("span", { class: "small dim" }, desc) : desc);

// ---- General ----

function general() {
  const { prefs } = app.data;
  const { shell } = app;
  return card({ title: t("general") },
    item(t("language"), null, pick(t("language"), prefs.language, [["auto", t("system")], ["en", "English"], ["zh", "中文"]], (language) => savePrefs({ language }))),
    item(t("theme"), null, segmented(t("theme"), prefs.theme, [["auto", t("system")], ["light", t("light")], ["dark", t("dark")]], (theme) => savePrefs({ theme }))),
    item(t("tray"), t("trayDesc"), pick(t("tray"), prefs.tray, ["usage", "quota", "tokens", "cost", "none"].map((id) => [id, t(`tray${id}`)]), (tray) => savePrefs({ tray }))),
    shell.autostart != null && item(t("autostart"), null, toggle(t("autostart"), shell.autostart, (on) => run("autostart", async () => { shell.autostart = await app.shellCall("set_autostart", { on }); }))));
}

// ---- Quotas ----

const flip = (list, key) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);
/** Whether an account's quotas are shown at all. */
function shownSwitch(id, name) {
  const { hiddenQuotas } = app.data.prefs;
  return toggle(name, !hiddenQuotas.includes(id), () => savePrefs({ hiddenQuotas: flip(hiddenQuotas, id) }));
}

function quotas() {
  const { prefs, quotas: states } = app.data;
  const agents = PROVIDERS.filter((p) => !p.quotaGroup && states[p.id]?.lastGood);
  return card({ title: t("quota") },
    item(t("quotaAs"), null, segmented(t("quotaAs"), String(prefs.quotaLeft), [["true", t("quotaLeft")], ["false", t("quotaUsed")]], (left) => savePrefs({ quotaLeft: left === "true" }))),
    agents.map((p) => {
      const off = prefs.hiddenQuotas.includes(p.id);
      const windows = [...new Map([states[p.id].lastGood, ...(states[p.id].lastGood.accounts ?? [])].flatMap((r) => r.windows ?? []).map((w) => [w.id, w])).values()];
      return item(p.name, null,
        !off && h("div", { class: "line wrap" }, windows.map((w) => {
          // Other vendors' models are shown only when chosen.
          const list = w.offBarByDefault ? "shownQuotas" : "hiddenQuotas";
          const key = `${p.id}:${w.id}`;
          const on = prefs[list].includes(key) === Boolean(w.offBarByDefault);
          return h("button", { class: `pill${on ? " on" : ""}`, "aria-pressed": String(on), onclick: () => savePrefs({ [list]: flip(prefs[list], key) }) }, localizeWindowLabel(w.long, app.lang));
        })),
        shownSwitch(p.id, p.name));
    }));
}

function apiKeys() {
  const { ui, data } = app;
  const accounts = data.apiKeys.filter((k) => k.source);
  const vendors = [...new Map(data.apiKeys.map((k) => [k.vendor, k.vendorName])).entries()];
  const form = ui.key;
  const close = () => { ui.key = null; app.render(); };
  const send = (options) => run("key", async () => {
    await app.job("save-key", options);
    ui.key = null;
    ui.sure = null;
    await app.reload({ tray: true });
  });
  const editor = form && h("form", { class: "form", novalidate: true, onsubmit: (event) => { event.preventDefault(); send(form); } },
    h("div", { class: "fields" },
      form.id == null && labelled(t("provider"), pick(t("provider"), form.vendor, vendors, (vendor) => { form.vendor = vendor; app.render(); })),
      labelled(t("name"), field("key", "name", { placeholder: t("nameHint") })),
      labelled(t("apiKey"), field("key", "key", { type: "password", autocomplete: "new-password", placeholder: form.id == null ? "" : t("keyKept") }))),
    h("div", { class: "line" }, noteOf("key"), h("span", { class: "space" }), button(t("cancel"), (event) => { event.preventDefault(); close(); }), button(t("save"), null, { kind: "primary", disabled: ui.busy.has("key") })));
  return card({ title: t("apiKeys"), sub: t("apiKeysDesc"), side: !form && button(t("addAccount"), () => { ui.key = { id: null, vendor: vendors[0][0], name: "", key: "" }; app.render(); }) },
    accounts.length === 0 && !form && h("p", { class: "dim" }, t("noKeys")),
    accounts.map((k) => (form?.id === k.id ? editor : item(h("span", { class: "line" }, logo(app.logoUrl(k.logo)), k.name ? `${k.vendorName} · ${k.name}` : k.vendorName), t(k.source === "saved" ? "keySaved" : "keyEnvironment"),
      k.source === "saved" && [
        button(t("edit"), () => { ui.key = { id: k.id, vendor: k.vendor, name: k.name, key: "" }; app.render(); }),
        button(ui.sure === k.id ? t("confirm") : t("remove"), () => { if (ui.sure === k.id) send({ id: k.id, vendor: k.vendor, remove: true }); else { ui.sure = k.id; app.render(); } }, { kind: "danger" }),
      ], shownSwitch(k.id, k.name || k.vendorName)))),
    form?.id === null && editor);
}

const antigravityDoes = (action, accountId) => run("agy", async () => {
  app.agy = await app.job("agy", { action, accountId });
  app.ui.sure = null;
  if (action !== "import") await app.reload({ force: true });
});
export const switchAntigravity = (accountId) => antigravityDoes("switch", accountId);

function antigravity() {
  const { ui, agy } = app;
  const act = antigravityDoes;
  if (!agy?.accounts || (agy.accounts.length === 0 && !agy.uncollected && !app.data.quotas.agy?.installed)) return null;
  const busy = ui.busy.has("agy");
  return card({ title: t("agyAccounts"), sub: t("agyDesc"), side: h("div", { class: "line" }, noteOf("agy", t("agyAdding")), button(t("add"), () => act("add"), { disabled: busy })) },
    agy.uncollected && item(t("agySignedIn", { name: agy.uncollected }), null, button(t("agyImport"), () => act("import"), { disabled: busy })),
    agy.accounts.length === 0 && !agy.uncollected && h("p", { class: "dim" }, t("agyNone")),
    agy.accounts.map((a) => item(a.label, a.active ? t("activeAccount") : null,
      !a.active && agy.canSwitch && button(t("agySwitch"), () => act("switch", a.id), { disabled: busy }),
      button(ui.sure === a.id ? t("confirm") : t("remove"), () => { if (ui.sure === a.id) act("remove", a.id); else { ui.sure = a.id; app.render(); } }, { kind: "danger", disabled: busy, tip: t("agyRemoveTip") }))));
}

// ---- Sync ----

/** What sync did last, in words. */
export function syncStatus() {
  const { sync } = app.data;
  if (!sync.url) return { text: t("syncNotSetUp"), dot: "" };
  if (app.ui.busy.has("sync")) return { text: t("syncing"), dot: "" };
  if (app.syncError) return { text: t("syncFailed", { message: reason(app.syncError) }), dot: "bad" };
  if (!sync.enabled) return { text: t("syncOff"), dot: "" };
  return sync.lastMs ? { text: t("synced", { time: ago(sync.lastMs) }), dot: "good" } : { text: t("neverSynced"), dot: "" };
}

export const syncNow = () => run("sync", async () => {
  try {
    await app.job("sync", { force: true });
    app.syncError = null;
  } catch (error) {
    app.syncError = error.message;
    throw error;
  }
  await app.reload();
});

const sameServer = (a, b) => { try { return new URL(a).origin === new URL(b).origin; } catch { return false; } };

function sync() {
  const { ui, data } = app;
  const saved = data.sync;
  ui.sync ??= { url: saved.url, username: saved.username, password: "", machine: saved.machine };
  const form = ui.sync;
  const send = (extra = {}) => run("save-sync", async () => {
    const { password, ...rest } = form;
    data.sync = (await app.job("save-sync", { form: { ...rest, ...(password ? { password } : {}), ...extra } })).sync;
    ui.sync = null;
    app.syncError = null;
    done("save-sync", t("saved"));
    if (data.sync.enabled) setTimeout(syncNow, 0);
  });
  const test = () => run("check-sync", async () => {
    await app.job("check-sync", { form });
    done("check-sync", t("testOk"));
  });
  const status = syncStatus();
  // What depends on the address follows it as it is typed.
  const password = field("sync", "password", { type: "password", autocomplete: "new-password" });
  const about = h("span", { class: "small dim" });
  const check = button(t("test"), (event) => { event.preventDefault(); test(); });
  const auto = toggle(t("autoSync"), saved.enabled, (on) => send({ enabled: on }));
  const follow = () => {
    const typed = form.url.trim().replace(/\/+$/, "");
    password.placeholder = !saved.hasPassword ? "" : sameServer(typed, saved.url) ? t("passwordSaved") : t("passwordAgain");
    about.textContent = saved.url && typed !== saved.url ? t("urlMoved") : t("urlDesc");
    check.disabled = auto.disabled = !typed;
  };
  follow();
  return card({ title: t("sync"), sub: t("autoSyncDesc") },
    item(t("autoSync"), h("span", { class: "line" }, status.dot && h("i", { class: `dot ${status.dot}` }), status.text),
      saved.url && button(t("syncNow"), syncNow, { disabled: ui.busy.has("sync") }), auto),
    h("form", { class: "form", novalidate: true, onsubmit: (event) => { event.preventDefault(); send(); } },
      h("div", { class: "fields" },
        h("div", { class: "whole" }, labelled(t("url"), field("sync", "url", { type: "url", placeholder: "https://example.com/dav/usage" }, follow), about)),
        labelled(t("username"), field("sync", "username")),
        labelled(t("password"), password),
        labelled(t("deviceName"), field("sync", "machine", { "aria-label": t("deviceName") }))),
      h("div", { class: "line" }, noteOf("check-sync", t("testing")) || noteOf("save-sync", t("saving")), h("span", { class: "space" }),
        check, button(t("save"), null, { kind: "primary" }))),
    data.devices.length > 1 && data.devices.map((d) => item(d.name, [d.local && t("thisComputer"), d.lastUsedMs ? t("lastUsed", { time: ago(d.lastUsedMs) }) : t("neverUsed")].filter(Boolean).join(" · "))));
}

// ---- Statistics ----

const every = (s) => (s === 3600 ? t("hourOne") : s === 60 ? t("minuteOne") : s % 60 ? t("seconds", { n: s }) : t("minutes", { n: s / 60 }));

function statistics() {
  const { config, timeZone } = app.data;
  const known = Intl.supportedValuesOf("timeZone");
  const zones = timeZone && !known.includes(timeZone) ? [timeZone, ...known] : known;
  const intervals = [...new Set([30, 60, 300, 900, 3600, config.refreshSeconds])].sort((a, b) => a - b);
  return card({ title: t("statistics") },
    item(t("includeCache"), t("includeCacheDesc"), toggle(t("includeCache"), config.includeCache, (includeCache) => saveConfig({ includeCache }))),
    item(t("weekStart"), null, segmented(t("weekStart"), String(config.weekStartsOn), [["1", t("monday")], ["0", t("sunday")]], (day) => saveConfig({ weekStartsOn: Number(day) }))),
    item(t("timeZone"), t("timeZoneDesc"), pick(t("timeZone"), timeZone, [["", t("system")], ...zones.map((z) => [z, z.replace(/_/g, " ")])], (zone) => { app.data.timeZone = zone; save("config", { timeZone: zone }); })),
    item(t("palette"), null, segmented(t("palette"), config.palette, ["blue", "green", "purple"].map((id) => [id, t(id)]), (palette) => saveConfig({ palette }))),
    item(t("refreshEvery"), t("refreshDesc"), pick(t("refreshEvery"), String(config.refreshSeconds), intervals.map((s) => [String(s), every(s)]), (s) => saveConfig({ refreshSeconds: Number(s) }))));
}

function sources() {
  const { ui, data } = app;
  const change = (source, patch) => save("sources", { sources: { [source.id]: patch } });
  return card({ title: t("sources") }, data.sources.map((source) => {
    const open = ui.folders?.id === source.id;
    const found = !source.enabled ? null : source.files > 0 ? count(source.files, "files", "fileOne") : t("notFound");
    return [
      item(source.label, h("button", {
        class: "link", "aria-expanded": String(open), onclick: () => { ui.folders = open ? null : { id: source.id, text: source.roots.join("\n") }; app.render(); },
      }, [found, source.errors > 0 && t("readErrors", { n: formatInt(source.errors) })].filter(Boolean).join(" · ") || t("folders"), icon("chevron")),
        toggle(source.label, source.enabled, (enabled) => { source.enabled = enabled; change(source, { enabled }); })),
      open && h("form", {
        class: "form", onsubmit: (event) => {
          event.preventDefault();
          const roots = ui.folders.text.split("\n").map((line) => line.trim()).filter(Boolean);
          ui.folders = null;
          change(source, { roots });
        },
      },
        labelled(t("folders"), h("textarea", { rows: String(Math.max(2, source.roots.length)), spellcheck: "false", "aria-label": t("folders"), value: ui.folders.text, oninput: (event) => { ui.folders.text = event.target.value; } }), t("foldersDesc")),
        h("div", { class: "line" }, h("span", { class: "space" }), button(t("save"), null, { kind: "primary" }))),
    ];
  }));
}

function data() {
  const { ui } = app;
  const theme = getComputedStyle(document.documentElement).colorScheme.trim();
  const make = () => run("export", async () => {
    const { path } = await app.job("export", { theme: theme === "light dark" ? "auto" : theme, lang: app.lang });
    ui.exported = path;
    done("export", t("exported", { path }));
  });
  return card({ title: t("data") },
    item(t("exportTitle"), t("exportDesc"), button(t("exportHtml"), make, { disabled: ui.busy.has("export") })),
    ui.note?.key === "export" && h("div", { class: "line item" }, noteOf("export"), !ui.note.bad && button(t("showFile"), () => app.shellCall("reveal", { path: ui.exported }))),
    item(t("ledger"), t("ledgerDesc"), h("code", { class: "small dim" }, app.data.dataDir)),
    item(t("version"), null, h("span", { class: "dim" }, app.shell.version)));
}

export function settingsPage() {
  if (!app.agy) {
    app.agy = {};
    app.job("agy").then((answer) => { app.agy = answer; app.render({ soft: true }); }, () => {});
  }
  const failed = ["prefs", "config", "sources", "autostart"].map((key) => noteOf(key)).filter(Boolean);
  return h("div", { class: "settings" }, failed.length > 0 && card({}, failed), general(), quotas(), apiKeys(), antigravity(), sync(), statistics(), sources(), data());
}

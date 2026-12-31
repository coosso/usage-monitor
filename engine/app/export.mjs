// The app's own pages with their data in one HTML file, to open anywhere
// without a server: every module is in the file, under a name of its own.
import { readFile, readdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const IMPORT = /((?:^|\n)(?:import|export)\s[^;"']*?\sfrom\s*)(["'])(\.[^"']+)\2/g;

const dataUrl = (type, content) => `data:${type};base64,${Buffer.from(content).toString("base64")}`;

/** The modules `entry` needs, itself included, each with its imports turned into names. */
export async function modulesOf(entry) {
  const found = new Map();
  const visit = async (name) => {
    if (found.has(name)) return;
    found.set(name, null);
    const needs = [];
    const source = (await readFile(path.join(ROOT, name), "utf8")).replace(IMPORT, (_, head, quote, specifier) => {
      const target = path.posix.join(path.posix.dirname(name), specifier);
      needs.push(target);
      return `${head}${quote}um/${target}${quote}`;
    });
    found.set(name, source);
    await Promise.all(needs.map(visit));
  };
  await visit(entry);
  return found;
}

/** What a report has no use for, or should not carry to whoever it is shown to. */
function publicData({ rows, plans, config, zone, timeZone, devices, quotas, stamp, at }) {
  const reading = (report) => {
    if (!report) return report;
    const { accounts: _names, activeAccountLabel: _label, activeAccountId: _id, account: _account, uncollectedLogin: _login, ...rest } = report;
    return rest;
  };
  return {
    rows, zone, timeZone, devices, stamp, at,
    config: { ...config, sources: [] },
    plans: plans.map((plan, i) => ({ ...plan, id: String(i), label: "" })),
    quotas: Object.fromEntries(Object.entries(quotas).map(([id, state]) => [id, { ...state, report: reading(state.report), lastGood: reading(state.lastGood) }])),
    prefs: { quotaLeft: true, hiddenQuotas: [], shownQuotas: [], apiAccounts: null, theme: "auto", language: "auto" },
    sync: { enabled: false, url: "", username: "", machine: "", hasPassword: false, lastMs: 0 },
    apiKeys: [], sources: [], dataDir: "",
  };
}

const inScript = (value) => JSON.stringify(value).replace(/</g, "\\u003c");

export async function buildReport(data, { theme = "auto", lang = "en" } = {}) {
  const [modules, css, logoFiles] = await Promise.all([
    modulesOf("ui/main.js"), readFile(path.join(ROOT, "ui/style.css"), "utf8"), readdir(path.join(ROOT, "engine/logos")),
  ]);
  const logos = Object.fromEntries(await Promise.all(logoFiles.filter((file) => file.endsWith(".svg"))
    .map(async (file) => [file, dataUrl("image/svg+xml", await readFile(path.join(ROOT, "engine/logos", file)))])));
  const imports = Object.fromEntries([...modules].map(([name, source]) => [`um/${name}`, dataUrl("text/javascript", source)]));
  return `<!doctype html>
<html lang="${lang === "zh" ? "zh-CN" : "en"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Usage Monitor</title>
<style>
${css}</style>
<script type="importmap">${inScript({ imports })}</script>
</head>
<body>
<div id="app"></div>
<div id="tip" role="tooltip" hidden></div>
<script>window.__USAGE_MONITOR_REPORT__ = ${inScript({ data: publicData(data), logos, theme: ["light", "dark"].includes(theme) ? theme : "auto", lang: lang === "zh" ? "zh" : "en" })};</script>
<script type="module">import "um/ui/main.js";</script>
</body>
</html>
`;
}

/** Writes the report into Downloads, or the home folder without one. */
export async function exportReport(ctx, data, options) {
  const downloads = path.join(ctx.home, "Downloads");
  const time = new Date(data.at).toISOString().replace(/[-:]/g, "").slice(0, 15).replace("T", "-");
  const file = path.join(existsSync(downloads) ? downloads : ctx.home, `usage-monitor-${time}.html`);
  await writeFile(file, await buildReport(data, options));
  return { path: file };
}

// How the pages reach the engine and the shell: through Tauri in the app,
// through the development server in a browser, and not at all in a report.
import { app } from "./app.js";

const tauri = window.__TAURI__;

async function answer(text) {
  const { ok, error, ...result } = JSON.parse(await text);
  if (!ok) throw new Error(error);
  return result;
}
const post = async (path, body) => (await fetch(path, { method: "POST", body: JSON.stringify(body) })).text();

/** Runs one of the engine's jobs (engine/worker.mjs). */
export const job = (name, options = {}) => answer(tauri ? tauri.core.invoke("job", { name, options }) : post(`/job/${name}`, options));

/** The heartbeat: the shell runs it, as the tray shows what it says. */
export const tick = (options) => answer(tauri ? tauri.core.invoke("tick", { options }) : post("/job/tick", options));

const NOT_IN_A_BROWSER = { shell_info: { platform: "browser", version: "dev", autostart: false } };
/** Asks the shell for something only it can do. */
export const shellCall = async (name, options = {}) => (tauri ? tauri.core.invoke(name, options) : NOT_IN_A_BROWSER[name]);

/** Hears of heartbeats run for other windows or by the clock, and of pages asked for in the tray. */
export function listen(on) {
  if (!tauri) return;
  tauri.event.listen("ticked", ({ payload }) => on.ticked(JSON.parse(payload)));
  tauri.event.listen("page", ({ payload }) => on.page(payload));
}

app.job = job;
app.shellCall = shellCall;

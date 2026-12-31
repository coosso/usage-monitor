// The words beside the icon in the menu bar or tray, in its tooltip and its menu.
import { quotaCards, tightest } from "../limits/lib/cards.js";
import { localizeWindowLabel } from "../shared/i18n.js";
import { formatCompact, formatCost, formatInt } from "../stats/analytics.js";

const WORDS = {
  en: { left: "left", used: "used", today: "Today", tokens: "tokens", requests: "requests", menu: { dashboard: "Open dashboard", refresh: "Refresh now", settings: "Settings…", quit: "Quit Usage Monitor" } },
  zh: { left: "剩余", used: "已用", today: "今天", tokens: "Token", requests: "次请求", menu: { dashboard: "打开仪表盘", refresh: "立即刷新", settings: "设置…", quit: "退出 Usage Monitor" } },
};

/**
 * `title` stands in the menu bar: today's tokens and those of all time, as
 * Herdr shows them, unless another figure was chosen.
 */
export function trayOf({ quotas, prefs, totals: { today, all }, lang }) {
  const words = WORDS[lang];
  const cards = quotaCards(quotas, Math.floor(Date.now() / 1000), { apiAccounts: prefs.apiAccounts, hidden: prefs.hiddenQuotas, shown: prefs.shownQuotas })
    .filter((card) => !card.api && card.meters.length > 0);
  const figure = (used) => `${Math.round(prefs.quotaLeft ? 100 - used : used)}%`;
  const closest = tightest(cards);
  const tokens = (sum) => formatCompact(sum.tokens, lang);
  const title = { usage: `${tokens(today)} / ${tokens(all)}`, quota: closest ? figure(closest.meter.used) : "", tokens: tokens(today), cost: formatCost(today.cost), none: "" }[prefs.tray];
  const quota = cards.map((card) => `${card.name}: ${card.meters.filter((m) => m.used != null)
    .map((m) => `${localizeWindowLabel(m.name, lang)} ${figure(m.used)}`).join(" · ")}`);
  return {
    title,
    menu: words.menu,
    tooltip: [
      quota.length ? `Usage Monitor · ${prefs.quotaLeft ? words.left : words.used}` : "Usage Monitor",
      ...quota,
      `${words.today}: ${tokens(today)} ${words.tokens} · ${formatCost(today.cost)} · ${formatInt(today.requests)} ${words.requests}`,
    ].join("\n"),
  };
}

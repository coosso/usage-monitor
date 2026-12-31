// The few words beside the icon in the menu bar or tray, and its tooltip.
import { quotaCards, tightest } from "../limits/lib/cards.js";
import { localizeWindowLabel } from "../shared/i18n.js";
import { formatCompact, formatCost, formatInt } from "../stats/analytics.js";

const WORDS = {
  en: { left: "left", used: "used", today: "Today", tokens: "tokens", requests: "requests" },
  zh: { left: "剩余", used: "已用", today: "今天", tokens: "Token", requests: "次请求" },
};

export function trayOf({ quotas, prefs, today, lang }) {
  const words = WORDS[lang];
  const cards = quotaCards(quotas, Math.floor(Date.now() / 1000), { apiAccounts: prefs.apiAccounts, hidden: prefs.hiddenQuotas, shown: prefs.shownQuotas })
    .filter((card) => !card.api && card.meters.length > 0);
  const figure = (used) => `${Math.round(prefs.quotaLeft ? 100 - used : used)}%`;
  const closest = tightest(cards);
  const title = { quota: closest ? figure(closest.meter.used) : "", tokens: formatCompact(today.tokens, lang), cost: formatCost(today.cost), none: "" }[prefs.tray];
  const quota = cards.map((card) => `${card.name}: ${card.meters.filter((m) => m.used != null)
    .map((m) => `${localizeWindowLabel(m.name, lang)} ${figure(m.used)}`).join(" · ")}`);
  return {
    title,
    tooltip: [
      quota.length ? `Usage Monitor · ${prefs.quotaLeft ? words.left : words.used}` : "Usage Monitor",
      ...quota,
      `${words.today}: ${formatCompact(today.tokens, lang)} ${words.tokens} · ${formatCost(today.cost)} · ${formatInt(today.requests)} ${words.requests}`,
    ].join("\n"),
  };
}

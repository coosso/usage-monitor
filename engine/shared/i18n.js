// How models, exact figures and quota windows are written.
import { formatCompact, formatInt } from "../stats/analytics.js";

// Brand words keep their own casing; every other word is capitalized.
const MODEL_WORDS = {
  gpt: "GPT",
  glm: "GLM",
  mai: "MAI",
  deepseek: "DeepSeek",
  minimax: "MiniMax",
  xhigh: "XHigh",
};

/**
 * A model id as people say it: "claude-opus-5-5" → "Claude Opus 5.5",
 * "deepseek-v4-flash" → "DeepSeek V4 Flash", "gpt-6.2-sol" → "GPT-6.2 Sol".
 * Split version digits rejoin with a dot; a date stamp (0731) stays a word.
 */
export function prettyModelName(raw) {
  if (typeof raw !== "string" || !raw.trim()) return raw ?? "";
  // "vendor/model:free": the vendor repeats the model's brand; the tag is a word.
  const [base, tag] = raw.trim().replace(/^[^/]*\//, "").split(":");
  const parts = base.split(/[-_\s]+/).filter(Boolean);
  const words = [];
  for (const part of parts) {
    const prev = words[words.length - 1];
    // 5-5 → 5.5, 4-6 → 4.6: short numbers after a version join it.
    if (/^\d{1,2}$/.test(part) && prev && /^(\d+(\.\d+)?|[a-z]\d+(\.\d+)?)$/i.test(prev.raw) && !prev.joined) {
      prev.raw = `${prev.raw}.${part}`;
      prev.joined = true;
      continue;
    }
    words.push({ raw: part, joined: false });
  }
  if (tag) words.push({ raw: tag, joined: false });
  const text = words.map(({ raw: word }) => {
    const lower = word.toLowerCase();
    if (MODEL_WORDS[lower]) return MODEL_WORDS[lower];
    // A letter and a version: v4 → V4, m2.7 → M2.7, k2.6 → K2.6, hy3 → HY3.
    const versioned = /^([a-z]+)(\d.*)$/i.exec(word);
    if (versioned) {
      const head = versioned[1].toLowerCase();
      if (MODEL_WORDS[head]) return `${MODEL_WORDS[head]}${versioned[2]}`;
      return head.length <= 2
        ? `${head.toUpperCase()}${versioned[2]}`
        : `${head[0].toUpperCase()}${head.slice(1)}${versioned[2]}`;
    }
    return /^[a-z]/.test(word) ? `${word[0].toUpperCase()}${word.slice(1)}` : word;
  }).join(" ");
  // GPT is written with its version: GPT-6.2.
  return text.replace(/^GPT (\d)/, "GPT-$1");
}

export function modelDisplayName(name, lang = "en") {
  return name === "Other" && lang === "zh" ? "其他" : prettyModelName(name);
}

/** Shows Chinese compact unit alongside exact integer when >= 1万 so tooltips stay intuitive and exact. */
export function formatTooltipNumber(value, lang = "en") {
  const exact = formatInt(value);
  if (lang !== "zh") return exact;
  const compact = formatCompact(value, "zh");
  return compact === exact ? exact : `${compact}（${exact}）`;
}

export function localizeWindowLabel(label, lang = "en") {
  if (lang !== "zh" || typeof label !== "string") return label ?? "";
  return label
    .replace(/\b5-hour\b/g, "5 小时")
    .replace(/\bWeekly\b/g, "每周")
    .replace(/\bMonthly\b/g, "每月");
}

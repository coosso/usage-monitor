// Which file in engine/logos/ stands for a model or its provider.
const PROVIDER_LOGO_FILES = {
  openai: "openai.svg",
  anthropic: "anthropic.svg",
  google: "googlegemini.svg",
  gemini: "googlegemini.svg",
  deepseek: "deepseek.svg",
  xai: "xai.svg",
  meta: "meta.svg",
  mistral: "mistralai.svg",
  aws: "amazonaws.svg",
  amazon: "amazonaws.svg",
  bedrock: "amazonaws.svg",
  opencode: "opencode.svg",
  ollama: "ollama.svg",
  zhipu: "zhipu.svg",
  zai: "zhipu.svg",
};

function providerLogo(provider) {
  const key = String(provider ?? "").toLowerCase().trim();
  if (!key || key === "unknown" || key === "unknown provider") return null;
  if (PROVIDER_LOGO_FILES[key]) return PROVIDER_LOGO_FILES[key];
  for (const [prefix, file] of Object.entries(PROVIDER_LOGO_FILES)) {
    if (key.startsWith(prefix)) return file;
  }
  return null;
}

const MODEL_LOGO_PATTERNS = [
  [/claude/i, "anthropic.svg"],
  [/gpt|\bo[1-9]/i, "openai.svg"],
  [/gemini/i, "googlegemini.svg"],
  [/deepseek/i, "deepseek.svg"],
  [/grok/i, "xai.svg"],
  [/mistral|mixtral|codestral/i, "mistralai.svg"],
  [/ollama/i, "ollama.svg"],
  [/llama/i, "meta.svg"],
  [/\bglm\b|glm[-_.]?\d|chatglm/i, "zhipu.svg"],
];

function modelLogo(model) {
  const key = String(model ?? "").toLowerCase().trim();
  if (!key || key === "unknown" || key === "unknown model") return null;
  const candidates = key.includes("/") ? [key.split("/").at(-1), key] : [key];
  for (const candidate of candidates) {
    for (const [pattern, file] of MODEL_LOGO_PATTERNS) {
      if (pattern.test(candidate)) return file;
    }
  }
  return null;
}

/** The model's own logo, else its provider's. */
export function usageLogo(model, provider) {
  return modelLogo(model) ?? providerLogo(provider);
}

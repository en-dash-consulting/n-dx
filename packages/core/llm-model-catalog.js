/**
 * Curated LLM model catalog for `ndx init`.
 *
 * This is a static, local catalog — intentionally small and not derived from
 * live vendor discovery. The catalog is used during interactive init to present
 * a keyboard-driven model selector after the user picks a provider.
 *
 * ## Tier
 *
 * Orchestration — same rules as cli.js: no domain-package imports.
 * The catalog duplicates a small amount of model metadata by design.
 * Contract tests (in tests/unit/init-llm.test.js) assert recommended defaults
 * stay aligned with runtime defaults.
 *
 * ## Shape
 *
 * Each vendor entry is an array of model descriptors:
 * - `id`          — canonical model ID persisted to .n-dx.json
 * - `label`       — friendly display name shown in the selector
 * - `recommended` — boolean; the recommended model is pre-selected and visually marked
 *
 * Exactly one model per vendor should have `recommended: true`.
 */

/**
 * @typedef {Object} ModelEntry
 * @property {string} id          Canonical model ID (persisted to config)
 * @property {string} label       Friendly display label
 * @property {boolean} recommended    Whether this is the recommended default
 */

/** @type {Record<string, ModelEntry[]>} */
export const LLM_MODEL_CATALOG = {
  codex: [
    { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", recommended: true },
    { id: "gpt-6.1-sol", label: "GPT-6.1 Sol", recommended: false },
    { id: "gpt-6.3-astra", label: "GPT-6.3 Astra", recommended: false },
    { id: "gpt-6.2-astra", label: "GPT-6.2 Astra", recommended: false },
    { id: "gpt-6.1-terra", label: "GPT-6.1 Terra", recommended: false },
    { id: "gpt-6-astra", label: "GPT-6 Astra", recommended: false },
    { id: "gpt-6-luna", label: "GPT-6 Luna", recommended: false },
    { id: "gpt-5.5", label: "GPT-5.5 (API key only; retired from ChatGPT sign-in)", recommended: false },
  ],
  claude: [
    { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", recommended: true },
    { id: "claude-opus-5-6", label: "Claude Opus 5.6", recommended: false },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", recommended: false },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", recommended: false },
    { id: "claude-fable-5-2", label: "Claude Fable 5.2", recommended: false },
    { id: "claude-fable-5-1", label: "Claude Fable 5.1", recommended: false },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", recommended: false },
    { id: "claude-haiku-4-5", label: "Claude Haiku 4.5", recommended: false },
  ],
  google: [
    { id: "gemini-4-carbon", label: "Gemini 4 Carbon", recommended: true },
    { id: "gemini-4-neon", label: "Gemini 4 Neon", recommended: false },
    { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", recommended: false },
    { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", recommended: false },
    { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash", recommended: false },
    { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite", recommended: false },
  ],
  // Local vendor: no static catalog — available models are fetched live from the
  // running LM Studio / Ollama server at /v1/models during `ndx init`.
  // If the server is not running at init time the model prompt is skipped gracefully.
  local: [],
};

/**
 * Get the model catalog for a specific vendor.
 *
 * @param {string} vendor  Provider key (e.g. "codex", "claude")
 * @returns {ModelEntry[] | undefined}  Model entries or undefined if vendor is unknown
 */
export function getModelsForVendor(vendor) {
  return LLM_MODEL_CATALOG[vendor];
}

/**
 * Get the recommended model for a specific vendor.
 *
 * @param {string} vendor  Provider key (e.g. "codex", "claude")
 * @returns {ModelEntry | undefined}  The recommended model entry, or undefined
 */
export function getRecommendedModel(vendor) {
  const models = LLM_MODEL_CATALOG[vendor];
  if (!models) return undefined;
  return models.find((m) => m.recommended);
}

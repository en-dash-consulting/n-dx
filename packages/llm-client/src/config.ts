/**
 * Unified configuration loading for Claude settings from .n-dx.json.
 *
 * Consolidates the three identical copies of loadClaudeConfig that existed
 * in hench, rex, and sourcevision into a single shared implementation.
 */

import { OPENAI_MODEL_COSTS, OPENAI_CONTEXT_WINDOWS } from "./openai-model-metadata.js";
import { resolveLayout } from "./layout.js";
import { warn } from "./output.js";
import { deepMerge, loadJSONFile } from "./project-config.js";
import { isRepoRestricted, isLocalConfigTracked, type RepoTrustStoreOptions } from "./repo-trust.js";
import { stripTrackedExecutionConfig } from "./tracked-config-clamp.js";
import { trustedLocalConfig, trustedProjectConfig } from "./credential-routing.js";
import type { ClaudeConfig } from "./types.js";
import { resolveVendorKey } from "./vendor-auth.js";
import {
  resolveCredential,
  TYPESAFE_API_KEY_ENV,
  TYPESAFE_CREDENTIAL,
  type CredentialStoreOptions,
} from "./credential-store.js";
import {
  LLM_VENDOR,
  DEFAULT_LLM_VENDOR,
  type LLMVendor,
  type LLMConfig,
  type TaskWeight,
  type TaskTier,
} from "./llm-types.js";


/**
 * Default Claude model ID used when no model is explicitly configured.
 *
 * This constant is the single source of truth for the Claude default within
 * the foundation layer. The orchestration-tier model catalog
 * (`packages/core/llm-model-catalog.js`) has a corresponding `recommended`
 * entry that must stay aligned — enforced by the catalog-runtime contract
 * test in `tests/e2e/catalog-runtime-contract.test.js`.
 */
export const DEFAULT_CLAUDE_MODEL = "claude-sonnet-5-6";

/**
 * Canonical 'newest model' per vendor.
 *
 * This is the single place to update when a vendor releases a new model.
 * All call sites that need a default model string derive it from here
 * via `resolveVendorModel()`.
 */
export const NEWEST_MODELS: Record<LLMVendor, string> = {
  [LLM_VENDOR.CLAUDE]: DEFAULT_CLAUDE_MODEL,
  [LLM_VENDOR.CODEX]: "gpt-6.2-sol",
  // Google: the most capable current model. `gemini-2.5-pro` held this slot
  // until Google began routing it to `gemini-3.8-flash` on 2026-12-01 (see
  // RETIRED_MODELS). `gemini-3.1-pro-preview` is a preview release — preview
  // IDs can be renamed or withdrawn, so it is not shipped as a default.
  [LLM_VENDOR.GOOGLE]: "gemini-4-carbon",
  // Local (LM Studio): no canonical model — depends on whatever is loaded.
  [LLM_VENDOR.LOCAL]: "",
};

/**
 * Google Gemini model catalog — maps task weight tiers to canonical Gemini model IDs.
 *
 * Three models span the cost/capability spectrum:
 *   light    — fast and cheap for simple classification and lightweight tasks
 *   standard — balanced for multi-turn agents and general analysis
 *   heavy    — highest capability for complex reasoning and long-horizon tasks
 *
 * NEWEST_MODELS.google points to the heavy (most capable) tier model. Callers that
 * want the recommended balanced model for interactive use should resolve via
 * resolveVendorModel("google", config, "standard").
 */
export const GOOGLE_MODELS: Record<TaskWeight, string> = {
  light: "gemini-3.5-flash-lite",
  standard: "gemini-4-hydrogen",
  heavy: "gemini-4-carbon",
};

/**
 * Model ids the vendor no longer serves as themselves (verified 2026-12-03):
 * shut down, or still answering but routed to a different model. They are not
 * offered in any model list and are never a default.
 *
 * Their rows stay in MODEL_COSTS and the context-window table on purpose: run
 * history recorded under these ids is still priced at the rates it was billed
 * at, and removing a row would reprice it at the fallback.
 *
 * - `gemini-2.5-pro` routes to `gemini-3.8-flash`, and `gemini-2.5-flash` to
 *   `gemini-3.5-flash-lite`, since 2026-12-01.
 * - `gemini-3.7-flash` routes to `gemini-3.8-flash`.
 * - `gpt-5.6-sol` and `gpt-5.6-terra` left the Codex picker on 2026-12-02 and
 *   switch to `gpt-6.2-sol` and `gpt-6.1-terra`.
 * - `gpt-5-codex`, `gpt-5.1-codex-max`, `gpt-5.1-codex-mini` and
 *   `gpt-5.2-codex` were shut down on 2026-07-23.
 * - `gpt-5`, `gpt-5-mini` and `gpt-5-nano` shut down on 2026-12-11.
 */
export const RETIRED_MODELS: ReadonlySet<string> = new Set([
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gemini-3.7-flash",
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5-codex",
  "gpt-5.1-codex-max",
  "gpt-5.1-codex-mini",
  "gpt-5.2-codex",
  "gpt-5",
  "gpt-5-mini",
  "gpt-5-nano",
]);

/**
 * Per-tier model mapping for task-weight-aware model selection.
 *
 * The `standard` tier equals NEWEST_MODELS for claude and codex (backward
 * compatibility). For Google, the heavy tier equals NEWEST_MODELS.google —
 * the most capable model — while standard is a balanced mid-tier.
 *
 * Invariant: TIER_MODELS.claude.standard === NEWEST_MODELS.claude
 *            TIER_MODELS.codex.standard  === NEWEST_MODELS.codex
 */
export const TIER_MODELS: Record<LLMVendor, Record<TaskWeight, string>> = {
  [LLM_VENDOR.CLAUDE]: {
    light: "claude-haiku-5-5",
    standard: NEWEST_MODELS.claude,
    heavy: "claude-opus-5-6",
  },
  [LLM_VENDOR.CODEX]: {
    light: "gpt-6-luna",
    standard: NEWEST_MODELS.codex, // gpt-6.2-sol
    heavy: "gpt-6.3-astra",
  },
  [LLM_VENDOR.GOOGLE]: GOOGLE_MODELS,
  // Local: no catalog — model is whatever LM Studio has loaded.
  [LLM_VENDOR.LOCAL]: { light: "", standard: "", heavy: "" },
};

/**
 * Maximum safe prompt size per vendor (in characters).
 *
 * Used by the CLI loop to bound the brief text before sending to the
 * vendor CLI, preventing prompts that exceed the vendor's context window.
 * Values are conservative — set well below the true context window limit
 * to leave room for the system prompt, retry notices, and model overhead.
 *
 * These caps are deliberately conservative and are NOT derived from the current
 * models' context windows — current Claude, Codex, and Gemini models all expose
 * 1M+ token windows (see MODEL_CONTEXT_WINDOWS). The caps bound CLI prompt size
 * for cost and latency reasons, so raising a model's window does not
 * automatically raise the cap here.
 */
export const VENDOR_CONTEXT_CHAR_LIMITS: Record<LLMVendor, number> = {
  [LLM_VENDOR.CLAUDE]: 640_000,
  [LLM_VENDOR.CODEX]: 400_000,
  // Gemini models have 1M+ token context windows; cap conservatively to
  // leave room for system prompt, tool definitions, and model overhead.
  [LLM_VENDOR.GOOGLE]: 800_000,
  // Local (LM Studio): conservative default — actual limit depends on the
  // loaded model. Users running large context models can set a higher cap
  // via llm.local.model config if needed.
  [LLM_VENDOR.LOCAL]: 128_000,
};

/**
 * Per-model context window sizes in tokens.
 *
 * Used by budget preflight to estimate whether a prompt fits within a model's
 * context window. OpenAI entries are API maxima; surface defaults and input limits live in
 * openai-model-metadata.ts and are applied separately by budget preflight.
 *
 * ~4 chars per token is the standard approximation for English prose.
 */
export const MODEL_CONTEXT_WINDOWS: Readonly<Record<string, number>> = {
  // Google Gemini
  "gemini-4-carbon": 1_000_000,
  "gemini-4-neon": 1_000_000,
  "gemini-4-hydrogen": 1_000_000,
  "gemini-3.8-flash": 1_000_000,
  "gemini-3.7-flash": 1_000_000,
  "gemini-3.6-flash": 1_000_000,
  "gemini-3.5-flash-lite": 1_000_000,
  "gemini-2.5-flash": 1_000_000,
  "gemini-2.5-pro": 1_000_000,
  // Claude
  "claude-haiku-5-5": 1_000_000,
  "claude-haiku-4-5": 200_000,
  "claude-fable-5-2": 1_000_000,
  "claude-fable-5-1": 1_000_000,
  "claude-opus-5-6": 1_000_000,
  "claude-sonnet-5-6": 1_000_000,
  "claude-opus-5-5": 1_000_000,
  "claude-sonnet-5-5": 1_000_000,
  "claude-fable-5": 1_000_000,
  "claude-opus-5": 1_000_000,
  "claude-opus-4-8": 1_000_000,
  "claude-sonnet-5": 1_000_000,
  "claude-sonnet-4-6": 1_000_000,
  "claude-opus-4-7": 1_000_000,
  ...OPENAI_CONTEXT_WINDOWS,
};

/** All four billed token kinds for one model, in USD per million tokens. */
export interface ModelCost {
  inputPerMToken: number;
  outputPerMToken: number;
  /** Writing a token into the prompt cache. At or above the input rate. */
  cacheWritePerMToken: number;
  /**
   * Writing a token into the 1-hour prompt cache. Absent when the vendor has no
   * separate rate; such a write is then priced at {@link cacheWritePerMToken}.
   */
  cacheWrite1hPerMToken?: number;
  /** Reading a token back out of the prompt cache. Below the input rate. */
  cacheReadPerMToken: number;
}

/**
 * Per-model cost constants (USD per million tokens).
 *
 * The single price table for the monorepo. Budget preflight reads the input
 * rate; `resolveModelPricing` in `model-pricing.ts` serves every other caller
 * (`ndx usage`, the dashboard's spend views). Values are approximate public
 * list pricing; OpenAI was verified 2026-11-16 (see openai-model-metadata.ts).
 * Other vendors retain their existing 2026-08 estimates.
 * Gemini Pro has tiered rates; the values here are the standard (higher) tier
 * so estimates never under-report.
 *
 * Cache rates are written out rather than computed from the input rate: a
 * multiplier expression such as `3.00 * 0.1` evaluates to 0.30000000000000004,
 * and a price table that cannot be compared with `toEqual` is a trap for every
 * downstream parity test. The multiplier each rate was derived from is here:
 *
 * | Vendor | Cache write | Cache read |
 * |--------|-------------|------------|
 * | Claude | 1.25x input for 5 minutes, 2x for 1 hour | 0.1x input (exceptions: Opus and Sonnet 5.5 and 5.6 0.05x, Fable 5.1 and 5.2 0.025x) |
 * | OpenAI | Model/duration-specific; see openai-model-metadata.ts | Model-specific |
 * | Google | 1x input (explicit cache write is billed as input) | 0.25x input (exceptions: Gemini 4 0.05x, 3.8 and 3.6 Flash 0.1x) |
 *
 * A Claude cache write is priced by how long it is kept: the recorded 1-hour
 * share at `cacheWrite1hPerMToken`, the rest at `cacheWritePerMToken`. Records
 * without the split are priced at the 5-minute rate.
 *
 * One known inaccuracy, which under-reports and which the aggregate data cannot
 * currently distinguish:
 *
 * - **Long-context surcharge.** Several models charge a higher rate above
 *   their per-request input threshold in a single request. Aggregates are summed across
 *   requests, so per-request input size is not recoverable here.
 */
export const MODEL_COSTS: Readonly<Record<string, ModelCost>> = {
  // Google Gemini — cache write at input, read at 0.25x (exceptions noted inline).
  // Gemini 4 (verified 2026-12-03): implicit caching only, read at 0.05x input.
  "gemini-4-carbon": {
    inputPerMToken: 4.00, outputPerMToken: 20.00,
    cacheWritePerMToken: 4.00, cacheReadPerMToken: 0.20,
  },
  "gemini-4-neon": {
    inputPerMToken: 3.00, outputPerMToken: 15.00,
    cacheWritePerMToken: 3.00, cacheReadPerMToken: 0.15,
  },
  "gemini-4-hydrogen": {
    inputPerMToken: 1.50, outputPerMToken: 7.50,
    cacheWritePerMToken: 1.50, cacheReadPerMToken: 0.075,
  },
  // Gemini 3.8 and 3.6 Flash (verified 2026-12-03): the rates from January 1,
  // 2027. Through December 31, 2026 they bill at half this, so until then
  // these rows over-report rather than under-report. Cache read at 0.1x.
  "gemini-3.8-flash": {
    inputPerMToken: 1.50, outputPerMToken: 7.50,
    cacheWritePerMToken: 1.50, cacheReadPerMToken: 0.15,
  },
  "gemini-3.6-flash": {
    inputPerMToken: 1.50, outputPerMToken: 7.50,
    cacheWritePerMToken: 1.50, cacheReadPerMToken: 0.15,
  },
  "gemini-3.7-flash": {
    inputPerMToken: 0.75, outputPerMToken: 3.75,
    cacheWritePerMToken: 0.75, cacheReadPerMToken: 0.1875,
  },
  "gemini-3.5-flash-lite": {
    inputPerMToken: 0.30, outputPerMToken: 2.50,
    cacheWritePerMToken: 0.30, cacheReadPerMToken: 0.075,
  },
  "gemini-2.5-flash": {
    inputPerMToken: 0.30, outputPerMToken: 2.50,
    cacheWritePerMToken: 0.30, cacheReadPerMToken: 0.075,
  },
  "gemini-2.5-pro": {
    inputPerMToken: 1.25, outputPerMToken: 10.00,
    cacheWritePerMToken: 1.25, cacheReadPerMToken: 0.3125,
  },
  // Claude — cache write at 1.25x input (2x for 1 hour), read at 0.1x (exceptions noted inline).
  "claude-haiku-4-5": {
    inputPerMToken: 1.00, outputPerMToken: 5.00,
    cacheWritePerMToken: 1.25, cacheWrite1hPerMToken: 2.00, cacheReadPerMToken: 0.10,
  },
  // Rates for prompts up to 100K tokens; above that the request bills at
  // $0.50 / $2.50, which aggregates cannot distinguish (see above).
  "claude-haiku-5-5": {
    inputPerMToken: 0.10, outputPerMToken: 0.50,
    cacheWritePerMToken: 0.125, cacheWrite1hPerMToken: 0.20, cacheReadPerMToken: 0.01,
  },
  // Cache read at 0.025x input.
  "claude-fable-5-2": {
    inputPerMToken: 8.00, outputPerMToken: 40.00,
    cacheWritePerMToken: 10.00, cacheWrite1hPerMToken: 16.00, cacheReadPerMToken: 0.20,
  },
  // Cache read at 0.025x input.
  "claude-fable-5-1": {
    inputPerMToken: 10.00, outputPerMToken: 50.00,
    cacheWritePerMToken: 12.50, cacheWrite1hPerMToken: 20.00, cacheReadPerMToken: 0.25,
  },
  // Opus 5.6 and Sonnet 5.6 (verified 2026-12-30) kept their 5.5 prices,
  // cache read at 0.05x input included.
  "claude-opus-5-6": {
    inputPerMToken: 4.00, outputPerMToken: 20.00,
    cacheWritePerMToken: 5.00, cacheWrite1hPerMToken: 8.00, cacheReadPerMToken: 0.20,
  },
  "claude-sonnet-5-6": {
    inputPerMToken: 2.00, outputPerMToken: 10.00,
    cacheWritePerMToken: 2.50, cacheWrite1hPerMToken: 4.00, cacheReadPerMToken: 0.10,
  },
  // Cache read at 0.05x input.
  "claude-opus-5-5": {
    inputPerMToken: 4.00, outputPerMToken: 20.00,
    cacheWritePerMToken: 5.00, cacheWrite1hPerMToken: 8.00, cacheReadPerMToken: 0.20,
  },
  // Cache read at 0.05x input: Sonnet 5.5 kept Sonnet 5's prices except this one.
  "claude-sonnet-5-5": {
    inputPerMToken: 2.00, outputPerMToken: 10.00,
    cacheWritePerMToken: 2.50, cacheWrite1hPerMToken: 4.00, cacheReadPerMToken: 0.10,
  },
  "claude-fable-5": {
    inputPerMToken: 10.00, outputPerMToken: 50.00,
    cacheWritePerMToken: 12.50, cacheWrite1hPerMToken: 20.00, cacheReadPerMToken: 1.00,
  },
  "claude-opus-5": {
    inputPerMToken: 5.00, outputPerMToken: 25.00,
    cacheWritePerMToken: 6.25, cacheWrite1hPerMToken: 10.00, cacheReadPerMToken: 0.50,
  },
  "claude-opus-4-8": {
    inputPerMToken: 5.00, outputPerMToken: 25.00,
    cacheWritePerMToken: 6.25, cacheWrite1hPerMToken: 10.00, cacheReadPerMToken: 0.50,
  },
  // Sonnet 5 is cheaper than Sonnet 4.6, not the same price. This row carried
  // 4.6's $3/$15 — the rates of the model it replaced — which overstated every
  // Sonnet 5 figure by 50%, and Sonnet is both the toolkit's standard tier and
  // the fallback every unrecognised model is priced at, so the error reached
  // far more surfaces than the runs that actually named this model.
  "claude-sonnet-5": {
    inputPerMToken: 2.00, outputPerMToken: 10.00,
    cacheWritePerMToken: 2.50, cacheWrite1hPerMToken: 4.00, cacheReadPerMToken: 0.20,
  },
  "claude-sonnet-4-6": {
    inputPerMToken: 3.00, outputPerMToken: 15.00,
    cacheWritePerMToken: 3.75, cacheWrite1hPerMToken: 6.00, cacheReadPerMToken: 0.30,
  },
  "claude-opus-4-7": {
    inputPerMToken: 5.00, outputPerMToken: 25.00,
    cacheWritePerMToken: 6.25, cacheWrite1hPerMToken: 10.00, cacheReadPerMToken: 0.50,
  },
  ...OPENAI_MODEL_COSTS,
};

/**
 * Map of shorthand model aliases to full Anthropic API model IDs.
 * The Claude CLI resolves these internally, but the API requires full IDs.
 *
 * Family aliases are pinned to literal IDs on purpose, not to TIER_MODELS
 * slots: a tier may move to another family, an alias must not. `sonnet`
 * follows NEWEST_MODELS because the Sonnet line is the standard default.
 */
const MODEL_ALIASES: Record<string, string> = {
  sonnet: NEWEST_MODELS.claude,
  opus: "claude-opus-5-6",
  haiku: "claude-haiku-5-5",
  fable: "claude-fable-5-2",
};

/**
 * Resolve a model string to a full Anthropic API model ID.
 *
 * Shorthand names like "sonnet", "opus", "haiku" are expanded to their full
 * model IDs. Strings that already look like full model IDs (contain "claude-")
 * are returned as-is.
 */
export function resolveModel(model: string): string {
  return MODEL_ALIASES[model] ?? model;
}

export function normalizeCodexModel(model: string): string {
  // Availability depends on authentication and provider. A model ID is an
  // operator pin, not an alias for a moving default; let the provider validate it.
  return model;
}

/**
 * Resolve the canonical model string for a given vendor, consulting the
 * project config first and falling back to the tier-appropriate model.
 *
 * This is the single authoritative resolver for vendor/model selection. Use
 * this instead of hardcoding or independently deriving model strings.
 *
 * Resolution order:
 * 1. Config tier-specific model (`llm.claude.lightModel` when weight='light')
 * 2. Vendor-specific model from config (`llm.claude.model` / `llm.codex.model`)
 * 3. Tier-appropriate model from `TIER_MODELS` based on `weight` parameter
 *
 * The `weight` parameter enables task-weight-aware model tiering:
 * - `'light'` — cheaper/faster models (haiku, gemini-flash-lite, gpt-6-luna)
 * - `'standard'` or omitted — full-capability balanced models (sonnet, gemini-4-hydrogen, gpt-6.2-sol)
 * - `'heavy'` — most capable models (opus, gemini-4-carbon, gpt-6.3-astra); always uses TIER_MODELS.heavy
 *
 * For the 'light' weight, if `lightModel` is configured, it takes precedence
 * over both `model` and `TIER_MODELS`. This allows users to customize which
 * model serves the light tier without affecting the standard tier.
 *
 * For Claude, the result is also passed through `resolveModel()` so that
 * shorthand aliases (e.g. "sonnet") are expanded to full API model IDs.
 *
 * @param vendor  The LLM vendor ("claude" | "codex" | "google").
 * @param config  Optional `LLMConfig` loaded from `.n-dx.json`.
 * @param weight  Optional task weight for tier-based selection. Defaults to 'standard'.
 * @returns       A fully-qualified model string ready for use in API calls.
 */
export function resolveVendorModel(
  vendor: LLMVendor,
  config?: LLMConfig,
  weight: TaskWeight = "standard",
): string {
  return resolveVendorModelWithSource(vendor, config, weight).model;
}

/**
 * The config key that supplied a resolved model, so a caller can say *why* a
 * model was picked without re-deriving the precedence:
 *
 * - `llm.model`, `llm.<vendor>.model`, `llm.<vendor>.lightModel` — that slot
 * - `llm.tiers.<vendor>.<tier>` — a per-tier override
 * - `llm.routes` — a configured route picked a tier whose catalog model ran
 * - `vendor-default` — the vendor's catalog model for the tier
 * - `explicit` — the caller passed the model in
 */
export type ModelSourceKey =
  | "explicit"
  | "llm.routes"
  | "llm.model"
  | `llm.${string}.model`
  | `llm.${string}.lightModel`
  | `llm.tiers.${string}.${string}`
  | "vendor-default";

/**
 * {@link resolveVendorModel} together with the slot that supplied the model.
 * This is the one implementation of the precedence — `resolveVendorModel`
 * returns its model half — so a reported source cannot drift from the choice.
 */
function resolveVendorModelWithSource(
  vendor: LLMVendor,
  config: LLMConfig | undefined,
  weight: TaskWeight,
): { model: string; source: ModelSourceKey } {
  const catalog = (model: string): { model: string; source: ModelSourceKey } => ({
    model,
    source: "vendor-default",
  });
  if (vendor === LLM_VENDOR.CLAUDE) {
    if (weight === "light") {
      // Light tier: only lightModel can override, then fall back to TIER_MODELS.light
      if (config?.claude?.lightModel) {
        return { model: resolveModel(config.claude.lightModel), source: "llm.claude.lightModel" };
      }
      return catalog(resolveModel(TIER_MODELS.claude.light));
    }
    if (weight === "heavy") {
      // Heavy tier: always uses the most capable model; no config override path.
      return catalog(resolveModel(TIER_MODELS.claude.heavy));
    }
    // Standard tier precedence: top-level llm.model > llm.claude.model > tier default.
    if (config?.model) {
      return { model: resolveModel(config.model), source: "llm.model" };
    }
    if (config?.claude?.model) {
      return { model: resolveModel(config.claude.model), source: "llm.claude.model" };
    }
    return catalog(resolveModel(TIER_MODELS.claude.standard));
  }
  if (vendor === LLM_VENDOR.CODEX) {
    if (weight === "light") {
      // Light tier: only lightModel can override, then fall back to TIER_MODELS.light
      if (config?.codex?.lightModel) {
        return { model: normalizeCodexModel(config.codex.lightModel), source: "llm.codex.lightModel" };
      }
      return catalog(TIER_MODELS.codex.light);
    }
    if (weight === "heavy") {
      // Heavy tier: always uses the most capable model; no config override path.
      return catalog(TIER_MODELS.codex.heavy);
    }
    // Standard tier precedence: top-level llm.model > llm.codex.model > tier default.
    if (config?.model) {
      return { model: normalizeCodexModel(config.model), source: "llm.model" };
    }
    if (config?.codex?.model) {
      return { model: normalizeCodexModel(config.codex.model), source: "llm.codex.model" };
    }
    return catalog(TIER_MODELS.codex.standard);
  }
  if (vendor === LLM_VENDOR.GOOGLE) {
    if (weight === "light") {
      if (config?.google?.lightModel) {
        return { model: config.google.lightModel, source: "llm.google.lightModel" };
      }
      return catalog(TIER_MODELS.google.light);
    }
    if (weight === "heavy") {
      // Heavy tier: always uses the most capable model; no config override path.
      return catalog(TIER_MODELS.google.heavy);
    }
    // Standard tier precedence: top-level llm.model > llm.google.model > tier default.
    if (config?.model) {
      return { model: config.model, source: "llm.model" };
    }
    if (config?.google?.model) {
      return { model: config.google.model, source: "llm.google.model" };
    }
    return catalog(TIER_MODELS.google.standard);
  }
  if (vendor === LLM_VENDOR.LOCAL) {
    // Light tier: prefer lightModel, then fall back to model, then "".
    if (weight === "light" && config?.local?.lightModel) {
      return { model: config.local.lightModel, source: "llm.local.lightModel" };
    }
    // Standard/heavy: prefer top-level model > llm.local.model > "" (use whatever is loaded).
    if (config?.model) return { model: config.model, source: "llm.model" };
    if (config?.local?.model) return { model: config.local.model, source: "llm.local.model" };
    return catalog(""); // LM Studio uses whichever model is currently loaded
  }

  // Unknown vendor: return whatever is registered, or empty string as a
  // safe sentinel (callers should not reach this branch in practice).
  return catalog((NEWEST_MODELS as Record<string, string>)[vendor] ?? "");
}

/**
 * Built-in task class → tier routes (the design's §04 call-site registry).
 *
 * Call sites declare *what kind of work a call is* — never a model — and
 * this registry supplies the default tier; `llm.routes` overrides it per
 * project. Light-tier classes are mechanical, structured, single-shot calls
 * whose output is machine-validated; judgment work that a user will read
 * stays on standard.
 *
 * `agent.execute` (the hench loop) deliberately defaults to `standard`, not
 * `heavy`: stronger-model-fewer-turns is a hypothesis to confirm with
 * telemetry, and `llm.routes["agent.execute"] = "heavy"` reaches the heavy
 * tier with no code change once the numbers support it.
 */
export const DEFAULT_ROUTES: Record<string, TaskTier> = {
  // hench
  "agent.execute": "standard",
  "git.commit-message": "light",
  "context.summarize": "light",
  "context.distill": "standard",
  // rex
  "prd.propose": "standard",
  "prd.consolidate-check": "light",
  "prd.decompose": "light",
  "prd.rename": "light",
  "prd.merge": "light",
  "prd.assess": "light",
  "prd.modify": "standard",
  "prd.clarify": "light",
  "prd.spec": "standard",
  "prd.smart-add": "standard",
  "prd.restructure": "standard",
  // Placement of a change on the product layer; uncalibrated, so its pick only
  // auto-accepts when it agrees with the rules.
  "prd.place": "standard",
  // Jev placement: additive to prd.place and deliberately not in
  // DEFAULT_JUDGMENT_ROUTES, so an exported TYPESAFE_API_KEY alone never enables it.
  "prd.place.judge": "standard",
  // Jev review of a migration plan (rex migrations/v1-to-v2): opt-in through
  // rex.placement.models or a migration option, never a default judgment route.
  "prd.migrate.judge": "standard",
  // sourcevision
  "code.classify": "light",
  "zone.enrich-scan": "light",
  "zone.enrich-deep": "standard",
  "zone.meta-eval": "standard",
  // Judgment classes (DEFAULT_JUDGMENT_ROUTES). Answered by Jev when a
  // judgment route resolves; the tier here is what resolveTaskModel reports
  // for them and has no text-model call site behind it.
  "finding.judge": "light",
  "zone.judge": "light",
  // web
  "sourcevision.ask": "standard",
};

/** What `resolveTaskModel` decided for one call. */
export interface TaskModelResolution {
  /** Fully-qualified model string, ready for the vendor's API/CLI. */
  model: string;
  /**
   * The routed tier. Reported even when an explicit model overrode the
   * model choice, so run records can describe routing intent; `free`
   * appears only when a configured free-tier model actually served it.
   */
  tier: TaskTier;
  /** Effort level from `llm.effort`, when a class rule matches. */
  effort?: string;
  /** The config key that supplied {@link model} — see {@link ModelSourceKey}. */
  source: ModelSourceKey;
}

/**
 * Match a task class against an exact-or-glob-prefix keyed map.
 * Exact match wins; among globs (`"prd.*"`, `"*"`), the longest prefix wins.
 */
function matchTaskClass(
  taskClass: string,
  map: Record<string, string> | undefined,
): string | undefined {
  if (!map) return undefined;
  if (map[taskClass] !== undefined) return map[taskClass];
  let best: { prefixLength: number; value: string } | undefined;
  for (const [key, value] of Object.entries(map)) {
    if (!key.endsWith("*")) continue;
    const prefix = key.slice(0, -1);
    if (!taskClass.startsWith(prefix)) continue;
    if (!best || prefix.length > best.prefixLength) {
      best = { prefixLength: prefix.length, value };
    }
  }
  return best?.value;
}

function isTaskTier(value: string): value is TaskTier {
  return value === "light" || value === "standard" || value === "heavy" || value === "free";
}

/** Vendor-appropriate normalization for an explicitly given model string. */
function normalizeExplicitModel(vendor: LLMVendor, model: string): string {
  if (vendor === LLM_VENDOR.CLAUDE) return resolveModel(model);
  if (vendor === LLM_VENDOR.CODEX) return normalizeCodexModel(model);
  return model;
}

/**
 * Resolve the model for a *task class* — the class→tier→model layer over
 * {@link resolveVendorModel}.
 *
 * Resolution order:
 * 1. An explicit model (CLI flag) wins outright, normalized for the vendor.
 * 2. `llm.routes[<class>]` picks the tier — exact match, then longest glob
 *    prefix — falling back to {@link DEFAULT_ROUTES}, then `standard`. An
 *    unrecognized tier name degrades to `standard`.
 * 3. A `free` tier resolves to `llm.tiers.<vendor>.free` when configured and
 *    otherwise falls through to `light`.
 * 4. `llm.tiers.<vendor>.<tier>` overrides the tier's model; otherwise the
 *    tier resolves through `resolveVendorModel` (which honors the legacy
 *    `lightModel` / `llm.model` slots before the `TIER_MODELS` catalog).
 *
 * Never throws: unknown classes route to `standard`, and a tier the vendor
 * cannot distinguish resolves to the nearest model the vendor has.
 */
export function resolveTaskModel(
  taskClass: string,
  config?: LLMConfig,
  opts?: { model?: string; vendor?: LLMVendor },
): TaskModelResolution {
  const vendor = opts?.vendor ?? config?.vendor ?? DEFAULT_LLM_VENDOR;
  const effort = matchTaskClass(taskClass, config?.effort);

  const configured = matchTaskClass(taskClass, config?.routes);
  // A judgment route names a System One model, not a tier. When the call
  // site falls back to text completion (no TYPESAFE_API_KEY), it should land
  // on the tier the registry would have picked, not on `standard`.
  const routed =
    configured === undefined || configured === JUDGMENT_ROUTE_TYPESAFE
      ? DEFAULT_ROUTES[taskClass]
      : configured;
  let tier: TaskTier = routed !== undefined && isTaskTier(routed) ? routed : "standard";

  if (opts?.model?.trim()) {
    return { model: normalizeExplicitModel(vendor, opts.model.trim()), tier, effort, source: "explicit" };
  }

  if (tier === "free") {
    const freeModel = config?.tiers?.[vendor]?.free;
    if (freeModel) return { model: freeModel, tier: "free", effort, source: `llm.tiers.${vendor}.free` };
    tier = "light";
  }

  const tierOverride = config?.tiers?.[vendor]?.[tier];
  if (tierOverride) {
    return {
      model: normalizeExplicitModel(vendor, tierOverride),
      tier,
      effort,
      source: `llm.tiers.${vendor}.${tier}`,
    };
  }

  const resolved = resolveVendorModelWithSource(vendor, config, tier);
  // A catalog model reached through a configured route was picked by the
  // route, not by the vendor default.
  const routedByConfig = configured !== undefined && configured !== JUDGMENT_ROUTE_TYPESAFE;
  return {
    model: resolved.model,
    tier,
    effort,
    source: resolved.source === "vendor-default" && routedByConfig ? "llm.routes" : resolved.source,
  };
}

// ── Judgment routes ──────────────────────────────────────────────────────────

/**
 * Route value naming TypeSafe's Jev, a System One model that answers typed
 * questions (choice / noul / score) with calibrated probabilities instead of
 * generating text. It is not an {@link LLMVendor}: it cannot serve a
 * completion, so it never appears in `LLM_VENDOR`, `TIER_MODELS`, or
 * `ClaudeClient.complete`. A call site that can phrase its work as a judgment
 * checks {@link resolveJudgmentRoute} before falling back to `resolveTaskModel`.
 */
export const JUDGMENT_ROUTE_TYPESAFE = "typesafe" as const;

/** The judgment routes a call site can be sent to. */
export type JudgmentRoute = typeof JUDGMENT_ROUTE_TYPESAFE;

// The TypeSafe key's env var is owned by the credential store, which reads it
// before its own file; re-exported here where callers have always found it.
export { TYPESAFE_API_KEY_ENV, TYPESAFE_CREDENTIAL };

/**
 * Task classes that go to Jev whenever the key is present and `llm.routes`
 * does not redirect them to a tier. Membership means the call site has a
 * judgment-shaped implementation — an enum-constrained answer per item with
 * no free text to parse — not merely that the class is cheap.
 */
export const DEFAULT_JUDGMENT_ROUTES: ReadonlySet<string> = new Set([
  "code.classify",
  "finding.judge",
  "zone.judge",
]);

/**
 * Decide whether a task class should be answered by a judgment model.
 *
 * Returns `"typesafe"` when all of:
 * 1. the `typesafe` credential resolves (`TYPESAFE_API_KEY` in `options.env`,
 *    then the per-user credential store) — without a key the helper is inert;
 * 2. {@link configuredJudgmentRoute} says the class wants Jev.
 *
 * Returns `undefined` otherwise; the caller then resolves a completion model
 * through `resolveTaskModel` exactly as before. `options` locates the key
 * (`env`, `ndxHome`); tests inject both.
 */
export function resolveJudgmentRoute(
  taskClass: string,
  config?: LLMConfig,
  options: CredentialStoreOptions = {},
): JudgmentRoute | undefined {
  if (!resolveCredential(TYPESAFE_CREDENTIAL, options)) {
    if (config?.typesafe?.required && configuredJudgmentRoute(taskClass, config)) {
      warnJevUnavailableOnce(taskClass, options.warn);
    }
    return undefined;
  }
  return configuredJudgmentRoute(taskClass, config);
}

let jevFallbackWarned = false;

/** `llm.typesafe.required`: one warning per process, however many calls fall back. */
function warnJevUnavailableOnce(taskClass: string, emit: ((message: string) => void) | undefined): void {
  if (jevFallbackWarned) return;
  jevFallbackWarned = true;
  (emit ?? warn)(
    `[llm] ${taskClass} is routed to TypeSafe Jev but no TypeSafe key is available (llm.typesafe.required is set), ` +
      `so the text model answers. Store a key: ndx config credentials.typesafe`,
  );
}

/** Forget that the fallback warning was shown (tests). */
export function resetJevFallbackWarning(): void {
  jevFallbackWarned = false;
}

/**
 * The judgment route `config` asks for, whether or not a key is available:
 * `llm.routes[<class>]` (exact match, then longest glob prefix, the same rules
 * as `resolveTaskModel`) is `"typesafe"`, **or** the class is in
 * {@link DEFAULT_JUDGMENT_ROUTES} and `llm.routes` does not send it to a tier.
 * An explicit tier always wins, so `llm.routes["*"] = "standard"` opts a whole
 * project out. A caller uses it to explain a fallback when the key is missing.
 */
export function configuredJudgmentRoute(
  taskClass: string,
  config?: LLMConfig,
): JudgmentRoute | undefined {
  const configured = matchTaskClass(taskClass, config?.routes);
  if (configured === JUDGMENT_ROUTE_TYPESAFE) return JUDGMENT_ROUTE_TYPESAFE;
  if (configured !== undefined) return undefined;
  return DEFAULT_JUDGMENT_ROUTES.has(taskClass) ? JUDGMENT_ROUTE_TYPESAFE : undefined;
}

/**
 * Whether `llm.routes` sends `taskClass` to a model tier (exact match, then
 * longest glob prefix — the rules of {@link resolveJudgmentRoute}).
 *
 * For a class that is Jev opt-in by key alone, a tier route is the project's
 * opt-out: it has no entry in {@link DEFAULT_JUDGMENT_ROUTES}, so
 * `resolveJudgmentRoute` cannot answer for it. `"typesafe"` and no route at all
 * both return false.
 */
export function routesToTier(taskClass: string, config?: LLMConfig): boolean {
  const configured = matchTaskClass(taskClass, config?.routes);
  return configured !== undefined && configured !== JUDGMENT_ROUTE_TYPESAFE;
}

/**
 * Recommended model per vendor for the adversarial review pass.
 *
 * ## Why review gets its own tier
 *
 * Review is a different workload from execution. It is read-heavy and
 * judgment-dense — the reviewer must construct a failure trigger, then try to
 * refute its own finding — but it is *short*: one diff, one pass, no
 * multi-hour tool loop. That inverts the usual cost calculus. The token volume
 * is a fraction of the implementation run it audits, so paying a higher
 * per-token rate for stronger reasoning costs little in absolute terms while
 * buying the thing review exists for: catching the defect the implementer
 * could not see.
 *
 * A weaker reviewer fails in the expensive direction. A missed critical
 * finding ships; a fabricated one costs a human triage cycle and erodes trust
 * in the whole pass. Neither is worth the few cents saved.
 *
 * ## Per-vendor rationale
 *
 * - **claude → `claude-opus-5-6`** ($4/$20 per MTok, 1M context). Opus-tier
 *   reasoning at 2x the price of the Sonnet 5.6 execution default ($2/$10),
 *   and below Opus 5 ($5/$25). `claude-fable-5-2` is stronger still but costs
 *   2x Opus 5.6 ($8/$40) — available via override, not worth it as the
 *   default for a single-pass review. Opus 5.6 requires 30-day data
 *   retention; a zero-data-retention organization pins `claude-opus-5-5`
 *   with `llm.reviewModel`.
 * - **codex → `gpt-6.2-sol`** for routine review; select the heavy review
 *   tier for `gpt-6.3-astra`. Workload recommendations verified against
 *   https://learn.chatgpt.com/docs/models on 2026-12-31,
 *   not n-dx benchmarks or evidence of account access. Effort stays at the
 *   client's default unless an explicit supported effort rule applies.
 * - **google → `gemini-4-carbon`.** The heavy tier; `gemini-4-hydrogen` is the
 *   balanced execution default.
 * - **local → `""`.** LM Studio serves whichever model is loaded; there is no
 *   second model to escalate to.
 *
 * Override precedence is handled by {@link resolveReviewModel}.
 */
export const REVIEW_MODELS: Record<LLMVendor, string> = {
  [LLM_VENDOR.CLAUDE]: TIER_MODELS.claude.heavy,
  [LLM_VENDOR.CODEX]: NEWEST_MODELS.codex,
  [LLM_VENDOR.GOOGLE]: TIER_MODELS.google.heavy,
  [LLM_VENDOR.LOCAL]: "",
};

/**
 * Resolve the model the adversarial review pass should run on.
 *
 * Precedence, highest first:
 * 1. `override` — the `--review-model=…` CLI flag.
 * 2. `llm.<vendor>.reviewModel` — vendor-pinned project config.
 * 3. `llm.reviewModel` — vendor-neutral project config.
 * 4. {@link REVIEW_MODELS} — the recommended default for the vendor.
 *
 * Note what is deliberately *absent*: `llm.model` and `llm.<vendor>.model`.
 * Those pin the execution model, and silently reusing them for review would
 * defeat the point of a separate tier — a project that pins Haiku for cheap
 * execution would get a Haiku reviewer without ever asking for one. Reviewers
 * only ever come from a review-specific setting or the recommended default.
 *
 * For the local vendor every branch may legitimately yield `""`, meaning
 * "whatever LM Studio has loaded" — callers must treat empty as "send no
 * model flag", not as an error.
 *
 * @param vendor    Active LLM vendor.
 * @param config    Optional `LLMConfig` loaded from `.n-dx.json`.
 * @param override  Optional explicit model (the `--review-model` flag value).
 * @returns         A model string, alias-expanded for Claude; `""` for local.
 */
export function resolveReviewModel(
  vendor: LLMVendor,
  config?: LLMConfig,
  override?: string,
): string {
  const expand = (model: string): string =>
    vendor === LLM_VENDOR.CLAUDE
      ? resolveModel(model)
      : vendor === LLM_VENDOR.CODEX
        ? normalizeCodexModel(model)
        : model;

  if (override) return expand(override);

  const vendorPinned =
    vendor === LLM_VENDOR.CLAUDE
      ? config?.claude?.reviewModel
      : vendor === LLM_VENDOR.CODEX
        ? config?.codex?.reviewModel
        : vendor === LLM_VENDOR.GOOGLE
          ? config?.google?.reviewModel
          : config?.local?.reviewModel;
  if (vendorPinned) return expand(vendorPinned);

  if (config?.reviewModel) return expand(config.reviewModel);

  return (REVIEW_MODELS as Record<string, string>)[vendor] ?? "";
}

/**
 * Extract a ClaudeConfig from a raw config object's "claude" section.
 */
function extractClaudeConfig(data: Record<string, unknown>): ClaudeConfig | null {
  if (!data.claude || typeof data.claude !== "object") return null;
  const claude = data.claude as Record<string, unknown>;
  const result: ClaudeConfig = {};
  if (typeof claude.cli_path === "string" && claude.cli_path) {
    result.cli_path = claude.cli_path;
  }
  if (typeof claude.api_key === "string" && claude.api_key) {
    result.api_key = claude.api_key;
  }
  if (typeof claude.api_endpoint === "string" && claude.api_endpoint) {
    result.api_endpoint = claude.api_endpoint;
  }
  if (typeof claude.model === "string" && claude.model) {
    result.model = claude.model;
  }
  if (typeof claude.lightModel === "string" && claude.lightModel) {
    result.lightModel = claude.lightModel;
  }
  if (typeof claude.reviewModel === "string" && claude.reviewModel) {
    result.reviewModel = claude.reviewModel;
  }
  if (claude.auth === "cli" || claude.auth === "api" || claude.auth === "auto") {
    result.auth = claude.auth;
  }
  return Object.keys(result).length > 0 ? result : null;
}

/** Options shared by the project-config loaders. */
export interface LoadProjectConfigOptions {
  /**
   * Where the repository trust store lives (tests relocate it). The loaders
   * ignore the tracked file's binary, endpoint and key-variable choices while
   * the repository is not trusted; see `tracked-config-clamp.ts`.
   */
  trust?: RepoTrustStoreOptions;
}

/**
 * The tracked project config as a reader may use it: whole once the user
 * trusts the checkout, otherwise without the keys that choose a binary, an
 * endpoint or a credential variable. The local file is merged afterwards by
 * the caller, so the user's own values still apply.
 */
export function clampTrackedProjectConfig(
  dir: string,
  projectData: Record<string, unknown> | null,
  options: LoadProjectConfigOptions = {},
): Record<string, unknown> | null {
  if (!projectData) return null;
  if (!isRepoRestricted(dir, options.trust)) return projectData;
  return stripTrackedExecutionConfig(projectData).root;
}

/** Apply both the tracked-local check and the complete execution clamp to a local config shipped by the repository. */
export function clampTrackedLocalConfig(dir: string, data: Record<string, unknown> | null, options: LoadProjectConfigOptions = {}): Record<string, unknown> | null {
  const gated = trustedLocalConfig(dir, data, options.trust);
  return isLocalConfigTracked(dir) ? clampTrackedProjectConfig(dir, gated, options) : gated;
}

/**
 * The project config and its machine-local overlay as the loaders read them:
 * each gated and clamped for trust, then deep-merged (local wins). Null when
 * neither file holds a JSON object. Shared by {@link loadClaudeConfig} and
 * `loadLLMConfig` (`llm-config.ts`).
 */
export async function loadMergedProjectConfig(
  dir: string,
  options: LoadProjectConfigOptions = {},
): Promise<Record<string, unknown> | null> {
  const { root, configFile, localConfigFile } = resolveLayout(dir);
  const projectData = clampTrackedProjectConfig(root, trustedProjectConfig(root, await loadJSONFile(configFile), options.trust), options);
  const localData = clampTrackedLocalConfig(root, await loadJSONFile(localConfigFile), options);

  // Merge project and local configs (local wins)
  if (projectData && localData) return deepMerge(projectData, localData);
  return localData ?? projectData;
}

/**
 * The base URL a vendor's API provider sends requests to: the configured
 * `api_endpoint`, else the vendor's default. One helper for every provider,
 * so the rule about *which* configured endpoint counts lives in one place:
 * the loaders drop an endpoint set in the tracked `.n-dx.json` while the
 * repository is not trusted, so an endpoint that reaches this function came
 * from the user's own local file or from a checkout they accepted — and only
 * then does a key taken from the environment travel to a non-default host.
 */
export function resolveApiEndpoint<D extends string | undefined>(
  block: { api_endpoint?: string } | undefined,
  defaultUrl: D,
): string | D {
  const configured = block?.api_endpoint;
  return typeof configured === "string" && configured.length > 0 ? configured : defaultUrl;
}

/**
 * Load the "claude" section from .n-dx.json in the given directory,
 * with .n-dx.local.json overrides merged on top (local wins).
 * Returns an empty object if neither file exists, is invalid, or has
 * no claude section.
 *
 * @param dir  The directory containing .n-dx.json (project root)
 */
export async function loadClaudeConfig(dir: string, options: LoadProjectConfigOptions = {}): Promise<ClaudeConfig> {
  const merged = await loadMergedProjectConfig(dir, options);
  if (merged) {
    // llm.claude.<field> over legacy claude.<field>, per field — the rule
    // resolveClaudeConfig (llm-config.ts) defines. The spread is that rule
    // because extractClaudeConfig copies only non-empty fields. Inlined, not
    // imported: llm-config.ts imports this module.
    const legacy = extractClaudeConfig(merged);
    const llm = merged.llm && typeof merged.llm === "object" ? (merged.llm as Record<string, unknown>) : undefined;
    const modern = llm ? extractClaudeConfig({ claude: llm.claude }) : null;
    return { ...(legacy ?? {}), ...(modern ?? {}) };
  }
  return {};
}

/**
 * Resolve the Claude API key ({@link resolveVendorKey}):
 * 1. claude.api_key from unified config (.n-dx.json)
 * 2. Environment variable specified by apiKeyEnv (default: ANTHROPIC_API_KEY)
 * 3. The per-user credential store's `claude` entry
 *
 * Whether a key may be used is `llm.claude.auth`'s decision
 * ({@link resolveVendorAuth}); this only finds one.
 *
 * @returns The resolved API key, or undefined if not found.
 */
export function resolveApiKey(
  claudeConfig: ClaudeConfig,
  apiKeyEnv = "ANTHROPIC_API_KEY",
): string | undefined {
  return resolveVendorKey(LLM_VENDOR.CLAUDE, { claude: claudeConfig }, { apiKeyEnv })?.value;
}

/**
 * Resolve the Claude CLI binary path with the following priority:
 * 1. claude.cli_path from unified config (.n-dx.json)
 * 2. "claude" (found on PATH)
 *
 * @returns The resolved binary path.
 */
export function resolveCliPath(claudeConfig: ClaudeConfig): string {
  return claudeConfig.cli_path ?? "claude";
}

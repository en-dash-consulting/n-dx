/**
 * Model-aware token pricing.
 *
 * One arithmetic and one price table for every surface that quotes a dollar
 * figure — `ndx usage`, `ndx status`, and the dashboard's spend views. Before
 * this module each surface carried its own `DEFAULT_PRICING` literal at Claude
 * Sonnet rates and applied it to every token regardless of which model spent
 * it, so a repo configured for Opus (5/25 rather than 3/15) had its bill
 * under-reported by exactly the Sonnet-to-Opus ratio.
 *
 * The rates live in `config.ts` next to `TIER_MODELS`, which already knows
 * every model id the toolkit can select. This module is the lookup and the
 * multiplication over them.
 *
 * Architectural note: this is foundation tier, so rex and web both import it
 * directly. That is deliberate — a shared table that either package copies is
 * a table that will drift.
 */

import { MODEL_COSTS, resolveModel, type ModelCost } from "./config.js";

/** Per-million-token rates for all four billed token kinds, plus the 1-hour cache write rate. */
export interface ModelTokenPricing {
  inputPerMillion: number;
  outputPerMillion: number;
  /** Writing a token to the prompt cache. At or above the input rate. */
  cacheWritePerMillion: number;
  /** Writing a token to the 1-hour cache. Absent when the model has no separate rate. */
  cacheWrite1hPerMillion?: number;
  /** Reading a token back from the prompt cache. Below the input rate. */
  cacheReadPerMillion: number;
}

/**
 * The model an unrecognised (or unrecorded) model id is priced as.
 *
 * Sonnet is the toolkit's standard tier, so it is the least-wrong single guess.
 * It is still a guess: callers must surface `known: false` rather than passing
 * a fallback-priced figure off as measured. Pricing an unknown model at zero
 * would be worse than being wrong — it would read as "this cost nothing".
 */
export const FALLBACK_PRICING_MODEL = "claude-sonnet-5-6";

/** Rates applied when a model id cannot be resolved. See {@link FALLBACK_PRICING_MODEL}. */
export const FALLBACK_MODEL_PRICING: ModelTokenPricing = toPricing(
  MODEL_COSTS[FALLBACK_PRICING_MODEL],
);

/** Outcome of a model-id lookup against {@link MODEL_COSTS}. */
export interface ResolvedModelPricing {
  /** The catalog id the rates came from, or {@link FALLBACK_PRICING_MODEL}. */
  modelId: string;
  pricing: ModelTokenPricing;
  /** False when the requested id was absent from the table and the fallback was used. */
  known: boolean;
}

/** Adapt a catalog entry to the per-million naming used by cost estimation. */
function toPricing(cost: ModelCost): ModelTokenPricing {
  return {
    inputPerMillion: cost.inputPerMToken,
    outputPerMillion: cost.outputPerMToken,
    cacheWritePerMillion: cost.cacheWritePerMToken,
    ...(cost.cacheWrite1hPerMToken !== undefined ? { cacheWrite1hPerMillion: cost.cacheWrite1hPerMToken } : {}),
    cacheReadPerMillion: cost.cacheReadPerMToken,
  };
}

/**
 * Resolve rates for a recorded model id.
 *
 * Recorded ids are not guaranteed to be catalog ids: a run may have stored a
 * CLI shorthand (`opus`), an older literal Codex model ID
 * (`gpt-5.4`), or a placeholder written by an older recorder (`unknown`).
 * Lookup therefore tries, in order: the id as given, the Claude alias
 * expansion, the undated base ID, and a case-normalised retry — then falls
 * back with `known: false`.
 */
export function resolveModelPricing(modelId?: string): ResolvedModelPricing {
  const raw = modelId?.trim().toLowerCase();
  if (raw) {
    // A dated snapshot is priced as the model it is a snapshot of. Vendors ship
    // ids like `claude-haiku-4-5-20251001` while the table is keyed on
    // `claude-haiku-4-5`, and without this the lookup misses and falls back to
    // {@link FALLBACK_PRICING_MODEL} — which is a *real* catalogue entry, so the
    // miss produced plausible dollars at the wrong model’s rates rather than
    // anything that looked wrong. Pricing only: model *selection* keeps the id
    // it was given.
    const undated = raw.replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, "");
    for (const candidate of [raw, resolveModel(raw), undated, raw.toLowerCase()]) {
      const cost = Object.hasOwn(MODEL_COSTS, candidate) ? MODEL_COSTS[candidate] : undefined;
      if (cost) return { modelId: candidate, pricing: toPricing(cost), known: true };
    }
  }
  return {
    modelId: FALLBACK_PRICING_MODEL,
    pricing: FALLBACK_MODEL_PRICING,
    known: false,
  };
}

/** The four billed token counts for one bucket of usage. */
export interface BillableTokens {
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  /** The part of `cacheCreationTokens` written to the 1-hour cache. Never added to it. */
  cacheCreation1hTokens?: number;
  cacheReadTokens: number;
}

/**
 * The 1-hour share of a cache-write count as a field to spread into a bucket:
 * capped at that count, and omitted when it is zero or not a number.
 */
export function cacheWrite1hShare(
  cacheCreationTokens: number,
  share: unknown,
): Pick<BillableTokens, "cacheCreation1hTokens"> {
  if (typeof share !== "number") return {};
  const capped = Math.min(share, cacheCreationTokens);
  return capped > 0 ? { cacheCreation1hTokens: capped } : {};
}

/** Add one bucket's 1-hour share to another's; the field stays absent while the sum is zero. */
export function addCacheWrite1h(
  target: Pick<BillableTokens, "cacheCreation1hTokens">,
  source: Pick<BillableTokens, "cacheCreation1hTokens">,
): void {
  if (source.cacheCreation1hTokens) {
    target.cacheCreation1hTokens = (target.cacheCreation1hTokens ?? 0) + source.cacheCreation1hTokens;
  }
}

/** Cost of one bucket of usage, split by token kind. */
export interface TokenCostBreakdown {
  inputCost: number;
  outputCost: number;
  cacheWriteCost: number;
  cacheReadCost: number;
  totalRaw: number;
}

/**
 * Price a bucket of tokens at one model's rates.
 *
 * All four kinds are billed. Cache tokens used to be omitted entirely, which
 * on a cache-heavy agent workload was not an approximation but an
 * order-of-magnitude error — and it hid the one term the cost work exists to
 * move.
 *
 * `cacheWriteCost` covers both cache durations. The 1-hour share is capped at
 * the cache-write count, and a model without a 1-hour rate prices it as an
 * ordinary cache write.
 */
export function priceTokens(
  tokens: BillableTokens,
  pricing: ModelTokenPricing,
): TokenCostBreakdown {
  const inputCost = (tokens.inputTokens / 1_000_000) * pricing.inputPerMillion;
  const outputCost = (tokens.outputTokens / 1_000_000) * pricing.outputPerMillion;
  const write1h = Math.min(tokens.cacheCreation1hTokens ?? 0, tokens.cacheCreationTokens);
  const write1hRate = pricing.cacheWrite1hPerMillion ?? pricing.cacheWritePerMillion;
  const cacheWriteCost =
    ((tokens.cacheCreationTokens - write1h) / 1_000_000) * pricing.cacheWritePerMillion +
    (write1h / 1_000_000) * write1hRate;
  const cacheReadCost = (tokens.cacheReadTokens / 1_000_000) * pricing.cacheReadPerMillion;
  return {
    inputCost,
    outputCost,
    cacheWriteCost,
    cacheReadCost,
    totalRaw: inputCost + outputCost + cacheWriteCost + cacheReadCost,
  };
}

/**
 * The shared price table and its lookup.
 *
 * Two things are load-bearing here and neither is obvious from the call sites:
 * every model the toolkit can *select* must be priceable (otherwise a routing
 * change silently moves spend onto the fallback rate), and an unknown id must
 * degrade to a labelled fallback rather than throwing or pricing at zero.
 */

import { describe, it, expect } from "vitest";
import { MODEL_COSTS, TIER_MODELS } from "../../src/config.js";
import { LLM_VENDOR } from "../../src/provider-interface.js";
import {
  addCacheWrite1h,
  cacheWrite1hShare,
  resolveModelPricing,
  priceTokens,
  priceRunUsage,
  uncoveredRunUsage,
  type PricedRun,
  FALLBACK_MODEL_PRICING,
  FALLBACK_PRICING_MODEL,
} from "../../src/model-pricing.js";

const PRICED_VENDORS = [LLM_VENDOR.CLAUDE, LLM_VENDOR.CODEX, LLM_VENDOR.GOOGLE] as const;

describe("the 1-hour share of cache writes", () => {
  it("is capped at the writes, and omitted when zero, negative or not a number", () => {
    expect(cacheWrite1hShare(100, 40)).toEqual({ cacheCreation1hTokens: 40 });
    expect(cacheWrite1hShare(100, 400)).toEqual({ cacheCreation1hTokens: 100 });
    for (const none of [0, -1, NaN, undefined, null, "40"]) expect(cacheWrite1hShare(100, none)).toEqual({});
    expect(cacheWrite1hShare(0, 40)).toEqual({});
  });

  it("adds up across buckets and stays absent while the sum is zero", () => {
    const bucket = {};
    addCacheWrite1h(bucket, {});
    expect(bucket).toEqual({});
    addCacheWrite1h(bucket, { cacheCreation1hTokens: 3 });
    addCacheWrite1h(bucket, { cacheCreation1hTokens: 4 });
    expect(bucket).toEqual({ cacheCreation1hTokens: 7 });
  });
});

describe("MODEL_COSTS covers the selectable catalog", () => {
  it("prices every model in TIER_MODELS for claude, codex and google", () => {
    const missing: string[] = [];
    for (const vendor of PRICED_VENDORS) {
      for (const modelId of Object.values(TIER_MODELS[vendor])) {
        if (!MODEL_COSTS[modelId]) missing.push(`${vendor}: ${modelId}`);
      }
    }
    expect(missing, `models the router can select but cannot price`).toEqual([]);
  });

  it("gives every entry all four token kinds at a positive rate", () => {
    for (const [modelId, cost] of Object.entries(MODEL_COSTS)) {
      for (const kind of [
        "inputPerMToken",
        "outputPerMToken",
        "cacheWritePerMToken",
        "cacheReadPerMToken",
      ] as const) {
        expect(cost[kind], `${modelId}.${kind}`).toBeGreaterThan(0);
      }
    }
  });

  it("keeps cache writes at or above input and cache reads below it", () => {
    // A write is at worst free of premium (OpenAI, Google) and at best a
    // premium (Claude); a read is always a fraction. A rate that inverts this
    // ordering is a transcription error, not a price change.
    for (const [modelId, cost] of Object.entries(MODEL_COSTS)) {
      expect(cost.cacheWritePerMToken, `${modelId} cache write`).toBeGreaterThanOrEqual(
        cost.inputPerMToken,
      );
      expect(cost.cacheReadPerMToken, `${modelId} cache read`).toBeLessThan(cost.inputPerMToken);
    }
  });

  it("gives every Claude model a 1-hour write rate of 2x input, and no other model one", () => {
    for (const [modelId, cost] of Object.entries(MODEL_COSTS)) {
      expect(cost.cacheWrite1hPerMToken, modelId).toBe(
        modelId.startsWith("claude-") ? cost.inputPerMToken * 2 : undefined,
      );
    }
  });

  it("prices output above input for every model", () => {
    for (const [modelId, cost] of Object.entries(MODEL_COSTS)) {
      expect(cost.outputPerMToken, `${modelId}`).toBeGreaterThan(cost.inputPerMToken);
    }
  });
});

describe("resolveModelPricing", () => {
  it("returns catalog rates for an exact model id", () => {
    const resolved = resolveModelPricing("claude-opus-5");
    expect(resolved.known).toBe(true);
    expect(resolved.modelId).toBe("claude-opus-5");
    expect(resolved.pricing.inputPerMillion).toBe(5);
    expect(resolved.pricing.outputPerMillion).toBe(25);
  });

  it("expands a Claude CLI shorthand", () => {
    expect(resolveModelPricing("opus")).toMatchObject({ modelId: "claude-opus-5-6", known: true });
    expect(resolveModelPricing("fable")).toMatchObject({ modelId: "claude-fable-5-2", known: true });
  });

  it.each([
    // Anthropic list pricing (USD per MTok). Cache read departs from the usual
    // 0.1x on Opus and Sonnet 5.5 and 5.6 (0.05x) and Fable 5.1 and 5.2 (0.025x).
    ["claude-opus-5-6", { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 }],
    ["claude-sonnet-5-6", { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 }],
    ["claude-opus-5-5", { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 }],
    ["claude-sonnet-5-5", { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 }],
    ["claude-fable-5-2", { input: 8, output: 40, cacheWrite: 10, cacheRead: 0.2 }],
    ["claude-haiku-5-5", { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 }],
    ["gemini-4-carbon", { input: 4, output: 20, cacheWrite: 4, cacheRead: 0.2 }],
    ["gpt-6.2-sol", { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 }],
    ["gpt-6.3-astra", { input: 8, output: 40, cacheWrite: 10, cacheRead: 0.4 }],
    ["gpt-6.2-astra", { input: 8, output: 40, cacheWrite: 10, cacheRead: 0.4 }],
    ["claude-fable-5-1", { input: 10, output: 50, cacheWrite: 12.5, cacheRead: 0.25 }],
    // Sonnet 5's $2/$10 launch price became its standard price; the scheduled
    // rise to $3/$15 was cancelled.
    ["claude-sonnet-5", { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 }],
  ])("prices %s at its list rates, dated snapshot included", (modelId, rates) => {
    for (const id of [modelId, `${modelId}-20261001`]) {
      const resolved = resolveModelPricing(id);
      expect(resolved.known, id).toBe(true);
      expect(resolved.modelId, id).toBe(modelId);
      expect(resolved.pricing).toEqual({
        inputPerMillion: rates.input,
        outputPerMillion: rates.output,
        cacheWritePerMillion: rates.cacheWrite,
        ...(modelId.startsWith("claude-") ? { cacheWrite1hPerMillion: rates.input * 2 } : {}),
        cacheReadPerMillion: rates.cacheRead,
      });
    }
  });

  it("keeps the superseded Claude 5 models priced as known", () => {
    for (const id of ["claude-sonnet-5", "claude-opus-5", "claude-fable-5"]) {
      expect(resolveModelPricing(id), id).toMatchObject({ modelId: id, known: true });
    }
  });

  it("does not attribute replacement-model prices to an older literal pin", () => {
    const resolved = resolveModelPricing("gpt-5.1-codex-mini");
    expect(resolved).toMatchObject({ known: true, pricing: { inputPerMillion: 0.25, outputPerMillion: 2 } });
  });

  it("prices a dated model snapshot at its base model", () => {
    // Vendors ship ids like `claude-haiku-4-5-20251001`; the table is keyed on
    // `claude-haiku-4-5`. The miss did not look like a miss: the fallback is
    // `claude-sonnet-5`, a real catalogue entry, so every haiku call was priced
    // at sonnet's rates and the figure looked measured.
    const dated = resolveModelPricing("claude-haiku-4-5-20251001");

    expect(dated.known).toBe(true);
    expect(dated.modelId).toBe("claude-haiku-4-5");
    expect(dated.pricing).toEqual(resolveModelPricing("claude-haiku-4-5").pricing);
    // The rates really do differ, which is what made the miss expensive.
    expect(dated.pricing).not.toEqual(FALLBACK_MODEL_PRICING);
  });

  it("does not invent a base model from a trailing number that is not a date", () => {
    // Only an 8-digit suffix is a date. A version like `jev-1.13.0` must stay
    // unknown rather than be trimmed into something that happens to match.
    expect(resolveModelPricing("jev-1.13.0").known).toBe(false);
    expect(resolveModelPricing("model-1234").known).toBe(false);
  });

  it("degrades an unknown id to a labelled fallback rather than throwing", () => {
    const resolved = resolveModelPricing("some-model-that-does-not-exist");
    expect(resolved.known).toBe(false);
    expect(resolved.modelId).toBe(FALLBACK_PRICING_MODEL);
    expect(resolved.pricing).toEqual(FALLBACK_MODEL_PRICING);
  });

  it("degrades a missing or blank id the same way", () => {
    for (const id of [undefined, "", "   "]) {
      expect(resolveModelPricing(id).known, `id=${JSON.stringify(id)}`).toBe(false);
    }
  });

  it("never falls back to a zero rate", () => {
    // Pricing an unknown model at zero reads as "this run was free", which is
    // a worse failure than being wrong by a known ratio.
    const { pricing } = resolveModelPricing("unknown");
    expect(pricing.inputPerMillion).toBeGreaterThan(0);
    expect(pricing.outputPerMillion).toBeGreaterThan(0);
  });
});

describe("priceTokens", () => {
  const oneMillionEach = {
    inputTokens: 1_000_000,
    outputTokens: 1_000_000,
    cacheCreationTokens: 1_000_000,
    cacheReadTokens: 1_000_000,
  };

  it("sums all four token kinds", () => {
    const cost = priceTokens(oneMillionEach, resolveModelPricing("claude-sonnet-5").pricing);
    expect(cost.inputCost).toBe(2);
    expect(cost.outputCost).toBe(10);
    expect(cost.cacheWriteCost).toBe(2.5);
    expect(cost.cacheReadCost).toBe(0.2);
    expect(cost.totalRaw).toBeCloseTo(14.7, 10);
  });

  it("prices the same tokens higher on Opus than on Sonnet", () => {
    const sonnet = priceTokens(oneMillionEach, resolveModelPricing("claude-sonnet-5").pricing);
    const opus = priceTokens(oneMillionEach, resolveModelPricing("claude-opus-5").pricing);
    expect(opus.totalRaw).toBeGreaterThan(sonnet.totalRaw);
  });

  describe("1-hour cache writes", () => {
    const writes = (model: string, cacheCreation1hTokens?: number) =>
      priceTokens(
        { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 1_000_000, cacheReadTokens: 0, cacheCreation1hTokens },
        resolveModelPricing(model).pricing,
      );

    it.each([
      ["all of them", 1_000_000, 8],
      ["half of them", 500_000, 6.5],
      ["none of them", 0, 5],
      ["an unrecorded share", undefined, 5],
      ["a share larger than the write count", 3_000_000, 8],
      ["a negative share", -2_000_000, 5],
    ])("prices %s on Opus 5.6", (_label, share, usd) => {
      const cost = writes("claude-opus-5-6", share);
      expect(cost.cacheWriteCost).toBe(usd);
      expect(cost.totalRaw).toBe(usd);
    });

    it("uses the ordinary write rate for a model without a 1-hour rate", () => {
      expect(writes("gpt-6.2-sol", 1_000_000).cacheWriteCost).toBe(writes("gpt-6.2-sol").cacheWriteCost);
    });
  });

  describe("priceRunUsage", () => {
    const million = { input: 1_000_000, output: 0 };

    it("prices each row at its own model and the uncovered rest at the run's", () => {
      const run: PricedRun = {
        model: "claude-sonnet-4-6",
        tokenUsage: { input: 4_000_000, output: 0 },
        turnTokenUsage: [million, { ...million, model: " " }, { ...million, model: "claude-opus-5" }],
      };
      expect(uncoveredRunUsage(run)).toMatchObject({ inputTokens: 1_000_000, outputTokens: 0 });
      expect(priceRunUsage(run)).toEqual({ totalRaw: 3 + 3 + 5 + 3, known: true });
    });

    it("never refunds rows that exceed the total", () => {
      const run = { model: "claude-sonnet-4-6", tokenUsage: { input: 0, output: 1_000_000 }, turnTokenUsage: [million] };
      expect(priceRunUsage(run).totalRaw).toBe(3 + 15);
    });

    it("prices a run with no rows as its total at its model", () => {
      expect(priceRunUsage({ model: "claude-opus-5", tokenUsage: million })).toEqual({ totalRaw: 5, known: true });
      expect(priceRunUsage({ model: "claude-opus-5" })).toEqual({ totalRaw: 0, known: true });
      expect(priceRunUsage({ model: "no-such-model" }).known).toBe(false);
    });

    it("is known only when every model it priced has a rate", () => {
      const reviewed = (model: string, reviewer: string) =>
        priceRunUsage({ model, tokenUsage: million, turnTokenUsage: [{ ...million, model: reviewer }] }).known;
      expect(reviewed("claude-opus-5", "no-such-model")).toBe(false);
      // Nothing was priced at the run's model.
      expect(reviewed("no-such-model", "claude-opus-5")).toBe(true);
    });

    it("treats a row's negative 1-hour share as none", () => {
      const writes = (cacheCreationInput: number, cacheCreation1hInput: number) => ({ cacheCreationInput, cacheCreation1hInput });
      const run = (share: number): PricedRun => ({
        model: "claude-opus-5-6",
        tokenUsage: writes(3_000_000, 1_500_000),
        turnTokenUsage: [writes(1_000_000, share), writes(1_000_000, 1_000_000)],
      });
      expect(uncoveredRunUsage(run(-2_000_000))).toEqual(uncoveredRunUsage(run(0)));
      // $5 for the damaged row, $8 for the other, $6.50 for the half-1-hour rest.
      expect(priceRunUsage(run(-2_000_000)).totalRaw).toBeCloseTo(19.5, 10);
    });

    it("treats fields of the wrong type as missing", () => {
      const broken = { model: 7, tokenUsage: { input: "x", output: 1_000_000 }, turnTokenUsage: { 0: null } };
      expect(priceRunUsage(broken as unknown as PricedRun).known).toBe(false);
      const nullRow = { model: "claude-opus-5", tokenUsage: million, turnTokenUsage: [null] };
      expect(priceRunUsage(nullRow as unknown as PricedRun).totalRaw).toBe(5);
    });
  });

  it("returns zero for zero tokens", () => {
    const cost = priceTokens(
      { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 },
      FALLBACK_MODEL_PRICING,
    );
    expect(cost.totalRaw).toBe(0);
  });
});

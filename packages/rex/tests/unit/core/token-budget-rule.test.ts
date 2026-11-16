import { describe, expect, it } from "vitest";
import { checkBudget, totalTokens, type AggregateTokenUsage } from "../../../src/core/token-usage.js";

const empty = { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, calls: 0 };
const usage: AggregateTokenUsage = {
  packages: { rex: { ...empty }, sv: { ...empty }, hench: { ...empty, inputTokens: 1, outputTokens: 2, cacheCreationTokens: 1000, cacheReadTokens: 10_000_000 } },
  totalInputTokens: 1, totalOutputTokens: 2,
  totalCacheCreationTokens: 1000, totalCacheReadTokens: 10_000_000, totalCalls: 1,
};

describe("token and cost budget rules", () => {
  it("excludes cache traffic from token limits while displaying all billed tokens", () => {
    const budget = checkBudget(usage, { tokens: 1000 });
    expect(budget.severity).toBe("ok");
    expect(budget.tokens?.used).toBe(3);
    expect(totalTokens(usage.packages.hench)).toBe(10_001_003);
  });
  it("includes cache traffic in estimated cost limits", () => {
    const budget = checkBudget(usage, { cost: 0.01 });
    expect(budget.severity).toBe("exceeded");
    expect(budget.cost?.used).toBeGreaterThan(0.01);
  });
});

/**
 * Token usage tracking utilities for sourcevision analyze.
 *
 * The empty aggregate, the per-call accumulator and the merge are llm-client's,
 * shared with rex and hench: {@link AnalyzeTokenUsage} is its
 * `AggregateTokenUsage` plus the vendor and model the manifest records.
 */

import { accumulateTokenUsage, emptyAggregateTokenUsage, mergeAggregateTokenUsage } from "@n-dx/llm-client";
import type { AnalyzeTokenUsage } from "../schema/index.js";

export { accumulateTokenUsage, mergeAggregateTokenUsage as mergeTokenUsage };

/** Create an empty AnalyzeTokenUsage accumulator. */
export function emptyAnalyzeTokenUsage(): AnalyzeTokenUsage {
  return emptyAggregateTokenUsage();
}

/**
 * Add a step's call count and input/output tokens to the aggregate — the
 * shape judgment, naming and narration steps report. Cache token counts are
 * not added.
 */
export function addCallUsage(
  aggregate: AnalyzeTokenUsage,
  calls: number,
  usage?: { input: number; output: number },
): void {
  aggregate.calls += calls;
  aggregate.inputTokens += usage?.input ?? 0;
  aggregate.outputTokens += usage?.output ?? 0;
}

/**
 * Add one call's input/output tokens to a step's running total; nothing when
 * the call reported no usage. Cache token counts are not added.
 */
export function addCallTokens(
  total: { input: number; output: number },
  usage?: { input: number; output: number },
): void {
  if (!usage) return;
  total.input += usage.input;
  total.output += usage.output;
}

/** Format token usage for display. Returns empty string when no tokens were used. */
export function formatTokenUsage(usage: AnalyzeTokenUsage): string {
  if (usage.calls === 0 || (usage.inputTokens === 0 && usage.outputTokens === 0)) {
    return "";
  }

  const total = usage.inputTokens + usage.outputTokens;
  const parts = [
    `${total.toLocaleString()} tokens`,
    `(${usage.inputTokens.toLocaleString()} in`,
    `/ ${usage.outputTokens.toLocaleString()} out)`,
  ];

  const cached = (usage.cacheCreationInputTokens ?? 0) + (usage.cacheReadInputTokens ?? 0);
  if (cached > 0) {
    parts.push(`+ ${cached.toLocaleString()} cached`);
  }

  if (usage.calls > 1) {
    parts.push(`across ${usage.calls} LLM calls`);
  }

  return parts.join(" ");
}

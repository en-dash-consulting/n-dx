/**
 * Real Claude Code stream-json sessions (2.1.336), reduced to the lines that
 * carry usage, with the usage each process really had.
 *
 * On the messages, input and cache counts are final and `output_tokens` is a
 * placeholder; the `result` line holds the true output count.
 *
 * The recordings also exist in hench's `tests/helpers/claude-usage-streams.ts`:
 * this package is the foundation tier, so its tests cannot import them.
 */

import type { TokenUsage } from "../../src/types.js";

export interface UsageStream {
  lines: Record<string, unknown>[];
  expected: TokenUsage;
}

type Counts = [input: number, output: number, cacheWrite: number, cacheRead: number];

/** `oneHour` adds the split of the cache writes that newer CLIs print. */
function usage([input, output, cacheWrite, cacheRead]: Counts, oneHour?: number): Record<string, unknown> {
  return {
    input_tokens: input,
    output_tokens: output,
    cache_creation_input_tokens: cacheWrite,
    cache_read_input_tokens: cacheRead,
    ...(oneHour !== undefined && {
      cache_creation: { ephemeral_5m_input_tokens: cacheWrite - oneHour, ephemeral_1h_input_tokens: oneHour },
    }),
  };
}

export function messageLine(id: string, counts: Counts, oneHour?: number): Record<string, unknown> {
  return { type: "assistant", parent_tool_use_id: null, message: { id, usage: usage(counts, oneHour) } };
}

export function resultLine(counts: Counts, oneHour?: number): Record<string, unknown> {
  return { type: "result", usage: usage(counts, oneHour) };
}

export const NEW_SESSION: UsageStream = {
  lines: [
    messageLine("msg_1", [2, 16, 8803, 25352]),
    messageLine("msg_2", [2, 16, 116, 34155]),
    messageLine("msg_3", [2, 1, 115, 34271]),
    resultLine([6, 294, 9034, 93778]),
  ],
  expected: { input: 6, output: 294, cacheCreationInput: 9034, cacheReadInput: 93778 },
};

/** The same session resumed: its `result` line covers the resumed process only. */
export const RESUMED_SESSION: UsageStream = {
  lines: [
    messageLine("msg_1", [2, 16, 180, 34386]),
    messageLine("msg_2", [2, 8, 116, 34566]),
    resultLine([4, 131, 296, 68952]),
  ],
  expected: { input: 4, output: 131, cacheCreationInput: 296, cacheReadInput: 68952 },
};

/** A finished background task woke the process, so it printed a second `result`. */
export const TWO_RESULTS: UsageStream = {
  lines: [
    messageLine("msg_1", [2, 16, 6001, 28177]),
    messageLine("msg_2", [2, 8, 278, 34178]),
    resultLine([4, 140, 6279, 62355]),
    messageLine("msg_3", [4, 3, 412, 34456]),
    resultLine([4, 53, 412, 34456]),
  ],
  expected: { input: 8, output: 193, cacheCreationInput: 6691, cacheReadInput: 96811 },
};

const SUBAGENT_LINE = { ...messageLine("msg_2", [2, 17, 25761, 0], 0), parent_tool_use_id: "toolu_1" };

/**
 * `result.usage` leaves the subagent's message out; repeats are one per content
 * block. The main conversation writes to the 1-hour cache, the subagent to the
 * 5-minute one.
 */
export const SPLIT_SUBAGENT_SESSION: UsageStream = {
  lines: [
    messageLine("msg_1", [2, 16, 6019, 28177], 6019),
    SUBAGENT_LINE,
    SUBAGENT_LINE,
    messageLine("msg_3", [2, 7, 515, 34196], 515),
    messageLine("msg_3", [2, 7, 515, 34196], 515),
    resultLine([4, 346, 6534, 62373], 6534),
  ],
  expected: { input: 6, output: 363, cacheCreationInput: 32295, cacheCreation1hInput: 6534, cacheReadInput: 62373 },
};

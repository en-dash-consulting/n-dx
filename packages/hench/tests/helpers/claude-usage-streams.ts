/**
 * Real Claude Code stream-json sessions (2.1.336), reduced to the lines that
 * carry usage, with the usage each process really had.
 *
 * On the messages, input and cache counts are final and `output_tokens` is a
 * placeholder; the `result` line holds the true output count.
 */

import type { TurnTokenUsage } from "../../src/schema/index.js";

export interface ExpectedUsage {
  input: number;
  output: number;
  cacheCreationInput: number;
  /** Only on streams that carry the cache-duration split. */
  cacheCreation1hInput?: number;
  cacheReadInput: number;
}

/** What a run's per-turn rows add up to, in every token field. */
export function sumRows(rows: readonly TurnTokenUsage[]): ExpectedUsage {
  const sum: ExpectedUsage = { input: 0, output: 0, cacheCreationInput: 0, cacheReadInput: 0 };
  for (const row of rows) {
    if (row.cacheCreation1hInput) sum.cacheCreation1hInput = (sum.cacheCreation1hInput ?? 0) + row.cacheCreation1hInput;
    sum.input += row.input;
    sum.output += row.output;
    sum.cacheCreationInput += row.cacheCreationInput ?? 0;
    sum.cacheReadInput += row.cacheReadInput ?? 0;
  }
  return sum;
}

export interface UsageStream {
  lines: Record<string, unknown>[];
  expected: ExpectedUsage;
}

type Counts = [input: number, output: number, cacheWrite: number, cacheRead: number];

function usage([input, output, cacheWrite, cacheRead]: Counts): Record<string, number> {
  return {
    input_tokens: input,
    output_tokens: output,
    cache_creation_input_tokens: cacheWrite,
    cache_read_input_tokens: cacheRead,
  };
}

function expected([input, output, cacheCreationInput, cacheReadInput]: Counts): ExpectedUsage {
  return { input, output, cacheCreationInput, cacheReadInput };
}

export function messageLine(id: string, counts: Counts, parentToolUseId: string | null = null): Record<string, unknown> {
  return { type: "assistant", parent_tool_use_id: parentToolUseId, message: { id, usage: usage(counts) } };
}

export function usageResultLine(numTurns: number, counts: Counts): Record<string, unknown> {
  return { type: "result", num_turns: numTurns, usage: usage(counts) };
}

/**
 * The line with the split of its cache writes, as the CLI prints it: the main
 * conversation writes to the 1-hour cache and subagents to the 5-minute one.
 */
export function withCacheSplit(line: Record<string, unknown>): Record<string, unknown> {
  const holder = (line.message ?? line) as { usage: Record<string, number> };
  const writes = holder.usage.cache_creation_input_tokens;
  const oneHour = line.parent_tool_use_id ? 0 : writes;
  const usage = {
    ...holder.usage,
    cache_creation: { ephemeral_5m_input_tokens: writes - oneHour, ephemeral_1h_input_tokens: oneHour },
  };
  return line.message ? { ...line, message: { ...holder, usage } } : { ...line, usage };
}

export const NEW_SESSION: UsageStream = {
  lines: [
    messageLine("msg_1", [2, 16, 8803, 25352]),
    messageLine("msg_2", [2, 16, 116, 34155]),
    messageLine("msg_3", [2, 1, 115, 34271]),
    usageResultLine(3, [6, 294, 9034, 93778]),
  ],
  expected: expected([6, 294, 9034, 93778]),
};

/** The same session resumed: its `result` line covers the resumed process only. */
export const RESUMED_SESSION: UsageStream = {
  lines: [
    messageLine("msg_1", [2, 16, 180, 34386]),
    messageLine("msg_2", [2, 8, 116, 34566]),
    usageResultLine(2, [4, 131, 296, 68952]),
  ],
  expected: expected([4, 131, 296, 68952]),
};

/** A finished background task woke the process, so it printed a second `result`. */
export const TWO_RESULTS: UsageStream = {
  lines: [
    messageLine("msg_1", [2, 16, 6001, 28177]),
    messageLine("msg_2", [2, 8, 278, 34178]),
    usageResultLine(2, [4, 140, 6279, 62355]),
    messageLine("msg_3", [4, 3, 412, 34456]),
    usageResultLine(1, [4, 53, 412, 34456]),
  ],
  expected: expected([8, 193, 6691, 96811]),
};

/** `result.usage` leaves the subagent's message out; repeats are one per content block. */
export const SUBAGENT_SESSION: UsageStream = {
  lines: [
    messageLine("msg_1", [2, 16, 6019, 28177]),
    messageLine("msg_2", [2, 17, 25761, 0], "toolu_1"),
    messageLine("msg_2", [2, 17, 25761, 0], "toolu_1"),
    messageLine("msg_3", [2, 7, 515, 34196]),
    messageLine("msg_3", [2, 7, 515, 34196]),
    usageResultLine(2, [4, 346, 6534, 62373]),
  ],
  expected: expected([6, 363, 32295, 62373]),
};

/** {@link SUBAGENT_SESSION} with the split: all but the subagent's 25761 writes are 1-hour. */
export const SPLIT_SUBAGENT_SESSION: UsageStream = {
  lines: SUBAGENT_SESSION.lines.map(withCacheSplit),
  expected: { ...SUBAGENT_SESSION.expected, cacheCreation1hInput: 6534 },
};

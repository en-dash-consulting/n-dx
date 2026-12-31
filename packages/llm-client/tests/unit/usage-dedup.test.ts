import { describe, it, expect } from "vitest";
import { usageMessageId, UsageMessageFilter } from "../../src/usage-dedup.js";

/**
 * One assistant message, counted once.
 *
 * Claude's stream-json emits one `assistant` line per *content block*, and
 * every line repeats the message's `usage`. A turn
 * that writes a sentence and calls three tools arrives as four lines carrying
 * one turn's tokens four times. Measured on a real session transcript: 234
 * usage-bearing lines carrying 57 distinct messages, a 4.27x over-count.
 */
describe("usageMessageId", () => {
  it("reads the id off a stream-json assistant line", () => {
    const line = {
      type: "assistant",
      message: { id: "msg_01ABC", usage: { input_tokens: 2, output_tokens: 7 } },
    };
    expect(usageMessageId(line)).toBe("msg_01ABC");
  });

  it("reads a top-level id when the payload is itself usage-bearing", () => {
    expect(usageMessageId({ id: "msg_02", usage: { input_tokens: 1 } })).toBe("msg_02");
  });

  it("ignores a top-level id on a payload with no usage", () => {
    // Plenty of stream lines carry an unrelated `id`. Treating those as
    // message identities would suppress distinct turns that follow them.
    expect(usageMessageId({ id: "tool_use_01", type: "tool_use" })).toBeUndefined();
  });

  it("returns undefined for payloads with no identity", () => {
    expect(usageMessageId({ usage: { input_tokens: 1 } })).toBeUndefined();
    expect(usageMessageId({ message: { usage: {} } })).toBeUndefined();
    expect(usageMessageId(null)).toBeUndefined();
    expect(usageMessageId("not an object")).toBeUndefined();
    expect(usageMessageId({ message: { id: "", usage: {} } })).toBeUndefined();
  });
});

describe("UsageMessageFilter", () => {
  const block = (id: string) => ({
    type: "assistant",
    message: { id, usage: { input_tokens: 2, output_tokens: 7 } },
  });

  it("accepts a message once and refuses its repeats", () => {
    const seen = new UsageMessageFilter();
    expect(seen.accept(block("msg_01"))).toBe(true);
    expect(seen.accept(block("msg_01"))).toBe(false);
    expect(seen.accept(block("msg_01"))).toBe(false);
    expect(seen.size).toBe(1);
  });

  it("accepts each distinct message", () => {
    const seen = new UsageMessageFilter();
    expect(seen.accept(block("msg_01"))).toBe(true);
    expect(seen.accept(block("msg_02"))).toBe(true);
    expect(seen.size).toBe(2);
  });

  it("collapses a multi-block turn to one count", () => {
    // The shape that caused the over-count: text block, then three tool_use
    // blocks, all four lines carrying the same finished message.
    const seen = new UsageMessageFilter();
    const accepted = [block("msg_01"), block("msg_01"), block("msg_01"), block("msg_01")]
      .filter((line) => seen.accept(line));
    expect(accepted).toHaveLength(1);
  });

  it("counts usage that carries no identity rather than dropping it", () => {
    // Vendors other than Claude stamp no message id. Refusing their usage
    // would trade a 4x over-count for a total loss, which is worse.
    const seen = new UsageMessageFilter();
    const anonymous = { usage: { input_tokens: 5, output_tokens: 5 } };
    expect(seen.accept(anonymous)).toBe(true);
    expect(seen.accept(anonymous)).toBe(true);
    expect(seen.size).toBe(0);
  });

  it("reports what it has already counted without recording it", () => {
    const seen = new UsageMessageFilter();
    expect(seen.has("msg_01")).toBe(false);
    seen.accept(block("msg_01"));
    expect(seen.has("msg_01")).toBe(true);
    expect(seen.size).toBe(1);
  });
});

describe("UsageMessageFilter.take", () => {
  const message = (id: string, extra: Record<string, unknown> = {}) => ({ type: "assistant", message: { id }, ...extra });
  const result = { type: "result" };

  it("counts a message once and lets the result line add only the rest", () => {
    const seen = new UsageMessageFilter();
    const line = message("msg_01", { parent_tool_use_id: null });
    const usage = { input: 2, output: 16, cacheReadInput: 100 };
    expect(seen.take(line, usage)).toEqual(usage);
    expect(seen.take(line, usage)).toBeNull();
    expect(seen.take(result, { input: 2, output: 90, cacheReadInput: 100 })).toEqual({ input: 0, output: 74 });
  });

  it("treats an absent parent_tool_use_id as the main conversation", () => {
    const seen = new UsageMessageFilter();
    seen.take(message("msg_01"), { input: 2, output: 1 });
    expect(seen.take(result, { input: 2, output: 1 })).toBeNull();
  });

  it("does not subtract a subagent's message from the result line", () => {
    const seen = new UsageMessageFilter();
    seen.take(message("msg_01", { parent_tool_use_id: "toolu_1" }), { input: 5, output: 5 });
    expect(seen.take(result, { input: 2, output: 9 })).toEqual({ input: 2, output: 9 });
  });

  it("starts over after each result line", () => {
    const seen = new UsageMessageFilter();
    seen.take(message("msg_01"), { input: 2, output: 1 });
    seen.take(result, { input: 2, output: 10 });
    expect(seen.take(result, { input: 3, output: 4 })).toEqual({ input: 3, output: 4 });
  });

  it("ends the interval at a result line without usage, and still knows its messages", () => {
    const seen = new UsageMessageFilter();
    seen.take(message("msg_01"), { input: 2, output: 16 });
    expect(seen.take(result, null)).toBeNull();
    expect(seen.take(message("msg_01"), { input: 2, output: 16 })).toBeNull();
    expect(seen.take(result, { input: 2, output: 40 })).toEqual({ input: 2, output: 40 });
  });

  it("does not record a message that carried no usage", () => {
    const seen = new UsageMessageFilter();
    expect(seen.take(message("msg_01"), null)).toBeNull();
    expect(seen.take(message("msg_01"), { input: 2, output: 1 })).toEqual({ input: 2, output: 1 });
  });

  it("lets the result line add only the 1-hour cache writes its messages left out", () => {
    const seen = new UsageMessageFilter();
    seen.take(message("msg_01"), { input: 2, output: 1, cacheCreationInput: 50, cacheCreation1hInput: 50 });
    seen.take(message("msg_02"), { input: 2, output: 1, cacheCreationInput: 20, cacheCreation1hInput: 20 });
    expect(seen.take(result, { input: 4, output: 9, cacheCreationInput: 100, cacheCreation1hInput: 90 })).toEqual({
      input: 0, output: 7, cacheCreationInput: 30, cacheCreation1hInput: 20,
    });
  });

  it("adds no 1-hour share when no cache writes are left to hold it", () => {
    const seen = new UsageMessageFilter();
    seen.take(message("msg_01"), { input: 2, output: 1, cacheCreationInput: 50 });
    expect(seen.take(result, { input: 2, output: 1, cacheCreationInput: 50, cacheCreation1hInput: 50 })).toBeNull();
  });

  it("never counts a negative remainder", () => {
    const seen = new UsageMessageFilter();
    seen.take(message("msg_01"), { input: 9, output: 1, cacheCreationInput: 50 });
    expect(seen.take(result, { input: 2, output: 6, cacheCreationInput: 20 })).toEqual({ input: 0, output: 5 });
  });
});

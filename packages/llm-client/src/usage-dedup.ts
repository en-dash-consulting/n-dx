/**
 * One assistant message, counted once.
 *
 * ## The defect this exists to prevent
 *
 * Claude's `--output-format stream-json` emits one `assistant` line per
 * *content block*, not per message. A turn that writes a sentence and then
 * calls three tools arrives as four lines — and every one of them carries the
 * message's `usage`. The same is true of the session transcripts Claude Code
 * writes under `~/.claude/projects/`.
 *
 * Every consumer that summed `message.usage` line by line therefore charged
 * each turn once per content block. Measured on a real session in this
 * repository's sibling project: 234 usage-bearing lines carrying only 57
 * distinct messages, for a 4.27x over-count — 23.5M cache-read tokens
 * reported against 5.5M actually read. That is the gap between a dashboard
 * reading "millions in seconds" and the thousands the vendor actually billed.
 *
 * ## Why first-wins
 *
 * The duplicates are byte-identical: the CLI repeats the same usage on each
 * block rather than streaming a partial that grows. Verified across a full
 * transcript — zero ids carried differing payloads. So later sightings are
 * pure repetition, and taking the last would gain nothing and mean retracting
 * usage already accumulated.
 *
 * ## What a message leaves out, and the `result` line completes
 *
 * A stream message's input and cache counts are final, but its `output_tokens`
 * is a placeholder from the start of the message. The true output count is only
 * on the `result` line, whose `usage` covers every main-conversation message
 * since the previous `result` line (measured on Claude Code 2.1.336). So
 * {@link UsageMessageFilter.take} counts only what that line adds to those
 * messages: adding it whole counts input and cache twice, and ignoring it loses
 * nearly all output.
 *
 * Subagent messages (`parent_tool_use_id` set) are not in `result.usage`, so
 * they count on their own and are never subtracted from it.
 *
 * ## Why a filter object rather than a pure function
 *
 * Deduplication is inherently stateful — it is a question about what has
 * already been seen. Pushing that state to the call site (a bare `Set` per
 * parse loop) is what let the three ingestion paths drift apart in the first
 * place. One object, constructed per run or per transcript read, keeps the
 * identity rule in a single place.
 *
 * A payload with no id is always accepted. Vendors other than Claude do not
 * stamp one, and refusing to count unidentifiable usage would trade a 4x
 * over-count for a total loss.
 *
 * @module llm-client/usage-dedup
 */

import { addTokenUsage } from "./token-usage.js";
import type { TokenUsage } from "./types.js";

/**
 * Read the vendor's message identity from a raw stream or transcript payload.
 *
 * Checks the two shapes that carry one: `message.id` (Claude stream-json
 * `assistant` lines and Claude Code transcript entries) and a top-level `id`
 * alongside a `usage` field (the Anthropic Messages API response shape).
 *
 * Returns `undefined` when the payload carries no usable identity — the
 * caller should then count the usage rather than discard it.
 */
export function usageMessageId(rawJson: unknown): string | undefined {
  if (!rawJson || typeof rawJson !== "object") return undefined;
  const root = rawJson as Record<string, unknown>;

  const message = root.message;
  if (message && typeof message === "object") {
    const id = (message as Record<string, unknown>).id;
    if (typeof id === "string" && id) return id;
  }

  // Top-level id only counts when this payload is itself usage-bearing.
  // Plenty of stream lines carry an unrelated `id`, and treating those as
  // message identities would suppress distinct turns.
  if (root.usage && typeof root.usage === "object") {
    const id = root.id;
    if (typeof id === "string" && id) return id;
  }

  return undefined;
}

/**
 * `total` less `counted`, never below zero; cache fields appear only when
 * non-zero. The 1-hour share never exceeds the cache writes that are left.
 */
function subtractTokenUsage(total: TokenUsage, counted: TokenUsage): TokenUsage {
  const left = (a = 0, b = 0): number => Math.max(0, a - b);
  const rest: TokenUsage = { input: left(total.input, counted.input), output: left(total.output, counted.output) };
  const creation = left(total.cacheCreationInput, counted.cacheCreationInput);
  const creation1h = Math.min(left(total.cacheCreation1hInput, counted.cacheCreation1hInput), creation);
  const read = left(total.cacheReadInput, counted.cacheReadInput);
  if (creation) rest.cacheCreationInput = creation;
  if (creation1h) rest.cacheCreation1hInput = creation1h;
  if (read) rest.cacheReadInput = read;
  return rest;
}

/**
 * Accepts each vendor message's usage exactly once.
 *
 * Construct one per run (or per transcript read). To count a Claude stream
 * including its `result` lines, use {@link take}. Otherwise call
 * {@link accept} before accumulating any `usage` payload:
 *
 * ```ts
 * const seen = new UsageMessageFilter();
 * for (const line of lines) {
 *   const json = JSON.parse(line);
 *   if (!seen.accept(json)) continue; // repeat of a message already counted
 *   total.input += json.message.usage.input_tokens;
 * }
 * ```
 */
export class UsageMessageFilter {
  private readonly seen = new Set<string>();
  /** Main-conversation usage {@link take} counted since the last `result` line. */
  private sinceResult: TokenUsage = { input: 0, output: 0 };
  /** The last main-conversation call {@link take} saw since the last `result` line. */
  private lastCall: { id: string | undefined; measured: boolean } | null = null;

  /**
   * Whether the last main-conversation call since the previous `result` line
   * reported its own input or cache tokens. If so, what the next `result` line
   * adds is not that call's context. Read it before passing that line to
   * {@link take}, which starts a new interval.
   */
  get lastCallMeasured(): boolean {
    return this.lastCall?.measured ?? false;
  }

  /**
   * True when this payload's usage has not been counted yet — and records it
   * as counted. False when it repeats a message already accepted.
   *
   * Payloads with no message identity always return true; see the module
   * note on why unidentifiable usage is counted rather than dropped.
   */
  accept(rawJson: unknown): boolean {
    const id = usageMessageId(rawJson);
    if (!id) return true;
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    return true;
  }

  /**
   * The part of a Claude stream line's usage not counted yet, or null when
   * there is none. `usage` is the line's own usage, already parsed, or null
   * when it carries none.
   *
   * A message counts in full the first time. A `result` line counts only what
   * it adds to the main-conversation messages since the previous one; see the
   * module note. One without usage counts nothing but still ends that interval,
   * so pass every `result` line. Pass `assistant` lines without usage too:
   * {@link lastCallMeasured} depends on them.
   */
  take(rawJson: Record<string, unknown>, usage: TokenUsage | null): TokenUsage | null {
    if (rawJson.type === "result") {
      const remainder = usage && subtractTokenUsage(usage, this.sinceResult);
      this.sinceResult = { input: 0, output: 0 };
      this.lastCall = null;
      return remainder && Object.values(remainder).some((count) => count > 0) ? remainder : null;
    }
    const fromSubagent = rawJson.parent_tool_use_id !== null && rawJson.parent_tool_use_id !== undefined;
    if (rawJson.type === "assistant" && !fromSubagent) this.noteCall(usageMessageId(rawJson), usage);
    if (!usage || !this.accept(rawJson)) return null;
    if (!fromSubagent) this.sinceResult = addTokenUsage(this.sinceResult, usage);
    return usage;
  }

  /** One message arrives as several lines: once one of them is measured, the call is. */
  private noteCall(id: string | undefined, usage: TokenUsage | null): void {
    const measured = !!usage && usage.input + (usage.cacheCreationInput ?? 0) + (usage.cacheReadInput ?? 0) > 0;
    const repeat = id !== undefined && id === this.lastCall?.id;
    this.lastCall = { id, measured: measured || (repeat && this.lastCallMeasured) };
  }

  /** Whether `id` has already been counted. Does not record it. */
  has(id: string): boolean {
    return this.seen.has(id);
  }

  /** Distinct messages counted so far. */
  get size(): number {
    return this.seen.size;
  }
}

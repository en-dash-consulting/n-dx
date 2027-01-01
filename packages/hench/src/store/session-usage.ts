/**
 * Read an assisted session's own token usage from its transcript.
 *
 * Claude message usage retains its UUID/count addressing. Codex rollout
 * cumulative counters are normalized into increments, with counter snapshots
 * persisted for resume and prefix truncation. Unsupported/reset counters are
 * reported to the command layer; they must not be presented as measured zero.
 *
 * Assisted runs — task work driven through the `/ndx-work` skill rather than a
 * spawned hench agent — used to record zero tokens, on the stated grounds that
 * "Claude Code does not expose its own token consumption to the running skill".
 * That is true of the tool surface and false of the filesystem: Claude Code
 * writes a JSONL transcript per session in which every assistant message carries
 * the API's `usage` object, and it exports `CLAUDE_CODE_SESSION_ID` to the tools
 * it runs. The numbers are therefore readable, and recording them beats
 * recording zeros.
 *
 * ## Why a cursor rather than a total
 *
 * One session routinely completes several tasks; the session this was built in
 * completed four. Summing the transcript at each `hench record` would attribute
 * the same tokens once per task — with cache reads in the tens of millions, the
 * over-count dwarfs the real figure. So each record takes only what accumulated
 * since the previous one, and the watermark is persisted per session under
 * `.hench/usage-cursors/`.
 *
 * The cursor holds both a message uuid and a count. The uuid is exact; the count
 * is the fallback, because transcripts are rewritten on compaction and a
 * remembered uuid can simply be gone. Re-summing from the top in that case would
 * double-count everything already recorded, so the count is used instead and the
 * caller is told the cursor was resynced.
 *
 * ## Marks: the start of a task, written by code
 *
 * A watermark says where the LAST record ended, which is the wrong boundary for
 * the first task in a session and for any task that began after unrelated
 * conversation. The skills used to close that gap by asking the model to type
 * the current time and pass it as `--startedAt`, and the delta filtered
 * messages by timestamp. That made the measurement depend on free text a model
 * produced. A {@link UsageMark} replaces it: `hench usage mark --task=<id>`
 * snapshots the transcript's cumulative usage and position at the moment the
 * task starts, and `hench record` computes the task's spend as the difference
 * between that snapshot and the transcript now — in code, from two positions
 * in the same file. Marks live beside the watermark in the session's cursor
 * file, keyed by task.
 *
 * ## Nested marks
 *
 * Marks nest. `/ndx-work` marks when a task starts and records when it ends; an
 * `/ndx-adversarial-review` run inside it marks and records within that still
 * -open window. The inner record is consumed first, so the outer one's window
 * contains a span that has already been attributed — observed as a review
 * claiming 10.9M tokens and the task containing it claiming 25.3M of which
 * those 10.9M were the review's, double-counted by `ndx usage`.
 *
 * So every record subtracts its claim from the marks still outstanding that
 * enclose it: {@link withClaimExcluded} accumulates it on each enclosing mark's
 * `excluded`, and {@link readUsageSinceMark} takes it off. The outer record then
 * claims its own window minus the inner one, which is what an operator
 * correcting this by hand arrives at.
 *
 * Clamping the mark to the watermark instead — starting at whichever is later —
 * was the obvious cheaper fix and is wrong: it also discards the task's own work
 * from before the inner mark was taken (77→155 in the case above), so the two
 * records sum to less than the window rather than to it.
 *
 * ## What this deliberately does not do
 *
 * It does not price the tokens, and it does not try to split one message's usage
 * across concurrent work. A record claims the spend that happened between two
 * positions in an append-only transcript — which is the honest granularity
 * available from one.
 *
 * @module hench/store/session-usage
 */

import { readFile, readdir, stat, writeFile, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseCodexUsage } from "./codex-session-usage.js";
import type { CountedTokenUsage } from "../schema/index.js";

/** Where Claude Code keeps per-project transcripts, relative to the config dir. */
const PROJECTS_SUBDIR = "projects";

/** Directory under `.hench/` holding one watermark file per session. */
const CURSOR_SUBDIR = "usage-cursors";

/** How far through a session's transcript a previous record already accounted. */
export interface SessionUsageCursor {
  /** The previous record ended on an incomplete Codex rollout snapshot. */
  usagePartial?: boolean;
  /** Cumulative Codex counters survive a resumed/truncated rollout. */
  totals?: CountedTokenUsage;
  /**
   * uuid of the last transcript message attributed. Exact when the transcript
   * still contains it.
   */
  lastUuid?: string;
  /** How many usage-bearing messages have been attributed. The fallback. */
  consumed: number;
  /**
   * Start-of-task snapshots not yet consumed by a record, keyed by the task id
   * they were taken for. Absent in cursor files written before marks existed.
   */
  marks?: Record<string, UsageMark>;
}

/**
 * Where a task started, as a position in the session transcript plus the
 * cumulative usage up to it. Written by `hench usage mark`, consumed by
 * `hench record`, which reports the difference between it and the transcript
 * at record time.
 */
export interface UsageMark {
  /** The start snapshot contained incomplete Codex records. */
  usagePartial?: boolean;
  /** The task (or `skill:<name>`) this mark was taken for. */
  task: string;
  /** When the mark was taken (ISO-8601). Metadata — never used to filter usage. */
  at: string;
  /** uuid of the last usage-bearing message at mark time. The exact boundary. */
  lastUuid?: string;
  /** Usage-bearing messages up to and including the boundary. The fallback. */
  consumed: number;
  /** Cumulative usage of the whole transcript at mark time, per token class. */
  totals: CountedTokenUsage;
  /**
   * Usage inside this mark's window that a later record already claimed — a
   * nested mark consumed before this one, or a markless record. Accumulated by
   * {@link withClaimExcluded} and subtracted by {@link readUsageSinceMark}, so
   * the span is attributed once.
   */
  excluded?: CountedTokenUsage;
  /** Messages those records claimed, subtracted from this mark's turn count. */
  excludedMessages?: number;
  /** Disjoint cumulative-counter spans already claimed by nested Codex records. */
  codexClaims?: Array<{ from: CountedTokenUsage; to: CountedTokenUsage }>;
}

/** A session that has had nothing attributed yet. */
export const EMPTY_CURSOR: SessionUsageCursor = { consumed: 0 };

/** Cumulative usage of a whole transcript, plus where it currently ends. */
export interface TranscriptUsageSnapshot {
  totals: CountedTokenUsage;
  /** Usage-bearing messages in the transcript. */
  messages: number;
  /** uuid of the last usage-bearing message, when it has one. */
  lastUuid?: string;
  /** Model of the last usage-bearing message. */
  model?: string;
}

export interface SessionUsageDelta {
  /** Usage accumulated since the cursor, in hench's own shape. */
  tokenUsage: CountedTokenUsage;
  /** How many assistant messages contributed. Zero means nothing new. */
  messages: number;
  /** Model of the most recent contributing message, when there was one. */
  model?: string;
  /**
   * Where the window began. With {@link SessionUsageDelta.cursor} as its end,
   * this is the span the record claims — what {@link withClaimExcluded} takes
   * off the marks that enclose it.
   */
  from: { lastUuid?: string; consumed: number };
  /** Where to resume next time. */
  cursor: SessionUsageCursor;
  /**
   * True when `lastUuid` was not found and the count-based fallback was used —
   * the transcript was rewritten under us, so the delta is approximate.
   */
  resynced: boolean;
}

/** What `hench record` reports when it consumed a mark. */
export interface MarkedUsageDelta extends SessionUsageDelta {
  /** The end of the window; `from` is its start. */
  to: { lastUuid?: string; consumed: number };
  /** Usage taken off because a record inside the window already claimed it. */
  excluded: CountedTokenUsage;
  /** Messages that exclusion removed. Zero when nothing nested inside. */
  excludedMessages: number;
}

interface TranscriptEntry {
  uuid?: string;
  timestamp?: string;
  message?: { id?: string; model?: string; usage?: Record<string, unknown> };
  /**
   * False when an earlier entry already carried this `message.id`.
   *
   * Claude Code writes one transcript line per *content block*, and every one
   * of them repeats the finished message in full — `usage` included. Summing
   * line by line therefore charges a turn once per block. Measured on a real
   * session: 234 usage-bearing lines carrying 57 distinct messages, a 4.27x
   * over-count that put 23.5M cache-read tokens against the 5.5M actually read.
   *
   * The repeats are kept in the list rather than filtered out, because the
   * cursor and the marks address positions by the *entry* uuid — which is
   * distinct per line — so dropping lines would move every boundary and
   * invalidate every cursor file already on disk. Only {@link sumUsage}
   * consults this flag, which fixes the arithmetic without touching the
   * addressing.
   *
   * Computed over the whole transcript, so a message whose blocks straddle a
   * cursor boundary is counted in the segment holding its first block and in
   * no other.
   */
  firstOfMessage?: boolean;
}

function numeric(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * Every usage-bearing transcript line, parsed, each flagged with whether it is
 * the first sighting of its message. A half-written tail line is skipped.
 *
 * See {@link TranscriptEntry.firstOfMessage} for why repeats are flagged
 * rather than dropped.
 */
function parseUsageEntries(transcript: string): TranscriptEntry[] {
  const codex = parseCodexUsage(transcript);
  if (codex.supported) return codex.entries;
  const entries: TranscriptEntry[] = [];
  const seen = new Set<string>();
  for (const line of transcript.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let parsed: TranscriptEntry;
    try {
      parsed = JSON.parse(line) as TranscriptEntry;
    } catch {
      // The transcript is appended to while the session runs, so a read can
      // land mid-write; the partial line is the next read's problem.
      continue;
    }
    if (!parsed?.message?.usage) continue;
    const id = parsed.message.id;
    // An entry with no message id is always counted: a vendor that stamps no
    // identity would otherwise lose its usage entirely, which is a worse
    // failure than the over-count this guards against.
    parsed.firstOfMessage = !id || !seen.has(id);
    if (id) seen.add(id);
    entries.push(parsed);
  }
  return entries;
}

function zeroUsage(): CountedTokenUsage {
  return { input: 0, output: 0, cacheCreationInput: 0, cacheReadInput: 0 };
}

/**
 * Add to the 1-hour share of `usage`'s cache writes, in place. The share never
 * exceeds the writes it is part of, and is omitted when zero.
 *
 * The cap also covers a mark saved before the share was recorded. Taking such a
 * mark off a transcript total leaves the mark's own share in, and the cap
 * removes what the remaining writes cannot hold.
 */
function addCacheWrite1h(usage: CountedTokenUsage, amount: number): void {
  const share = Math.min((usage.cacheCreation1hInput ?? 0) + amount, usage.cacheCreationInput);
  if (share > 0) usage.cacheCreation1hInput = share;
}

/**
 * Sum the usage of some entries, and note the last model seen.
 *
 * Repeat sightings of a message contribute no tokens — they are one turn
 * written out once per content block — but still update the model, since a
 * repeat witnesses which model produced the turn as well as the first does.
 */
function sumUsage(entries: TranscriptEntry[]): { totals: CountedTokenUsage; model?: string } {
  const totals = zeroUsage();
  let model: string | undefined;
  for (const entry of entries) {
    if (entry.message?.model) model = entry.message.model;
    if (entry.firstOfMessage === false) continue;
    const usage = entry.message?.usage ?? {};
    totals.input += numeric(usage.input_tokens);
    totals.output += numeric(usage.output_tokens);
    const writes = numeric(usage.cache_creation_input_tokens);
    totals.cacheCreationInput += writes;
    const split = usage.cache_creation as Record<string, unknown> | null | undefined;
    // Capped per message: against the running total, the result would depend on message order.
    addCacheWrite1h(totals, Math.max(0, Math.min(numeric(split?.ephemeral_1h_input_tokens), writes)));
    totals.cacheReadInput += numeric(usage.cache_read_input_tokens);
  }
  return { totals, model };
}

/**
 * The whole transcript's cumulative usage and its current end. This is what a
 * mark records, and what a record compares against.
 */
export function snapshotTranscriptUsage(transcript: string): TranscriptUsageSnapshot {
  const entries = parseUsageEntries(transcript);
  const { totals, model } = sumUsage(entries);
  const last = entries.length > 0 ? entries[entries.length - 1] : undefined;
  return { totals, messages: entries.length, lastUuid: last?.uuid, model };
}

/** Build a mark for `task` from the transcript as it stands now. */
export function takeUsageMark(transcript: string, task: string, at = new Date().toISOString()): UsageMark {
  const snapshot = snapshotTranscriptUsage(transcript);
  const codex = parseCodexUsage(transcript);
  return { task, at, lastUuid: snapshot.lastUuid, consumed: snapshot.messages, totals: snapshot.totals,
    ...(codex.supported && codex.status === "partial" ? { usagePartial: true } : {}),
  };
}

/** A stale rollout must not rewind any boundary already observed in this session. */
export function usageCountersRegressed(totals: CountedTokenUsage, cursor: SessionUsageCursor): boolean {
  const boundaries = [cursor.totals, ...Object.values(cursor.marks ?? {}).map((mark) => mark.totals)];
  return boundaries.some((boundary) => boundary &&
    (["input", "output", "cacheReadInput", "cacheCreationInput"] as const).some((key) => totals[key] < boundary[key]));
}

/**
 * Resolve a transcript position to an index in `entries`.
 *
 * A position names the last entry BEFORE the span it opens, so the index
 * returned is the first entry of that span. The uuid is exact; `consumed` is
 * the fallback for a transcript rewritten under us.
 */
function resolvePosition(
  entries: TranscriptEntry[],
  position: { lastUuid?: string; consumed: number },
): { index: number; resynced: boolean } {
  if (!position.lastUuid) return { index: Math.min(position.consumed, entries.length), resynced: false };
  const found = entries.findIndex((e) => e.uuid === position.lastUuid);
  if (found === -1) return { index: Math.min(position.consumed, entries.length), resynced: true };
  return { index: found + 1, resynced: false };
}

function subtractUsage(from: CountedTokenUsage, amount: CountedTokenUsage): CountedTokenUsage {
  const rest: CountedTokenUsage = {
    input: Math.max(0, from.input - amount.input),
    output: Math.max(0, from.output - amount.output),
    cacheCreationInput: Math.max(0, from.cacheCreationInput - amount.cacheCreationInput),
    cacheReadInput: Math.max(0, from.cacheReadInput - amount.cacheReadInput),
  };
  addCacheWrite1h(rest, (from.cacheCreation1hInput ?? 0) - (amount.cacheCreation1hInput ?? 0));
  return rest;
}

function addUsage(a: CountedTokenUsage, b: CountedTokenUsage): CountedTokenUsage {
  const sum: CountedTokenUsage = {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheCreationInput: a.cacheCreationInput + b.cacheCreationInput,
    cacheReadInput: a.cacheReadInput + b.cacheReadInput,
  };
  addCacheWrite1h(sum, (a.cacheCreation1hInput ?? 0) + (b.cacheCreation1hInput ?? 0));
  return sum;
}

/**
 * Charge a record's claim to every outstanding mark whose window encloses it.
 *
 * `claim` is the span a record just took — `from` its start, `to` its end. A
 * mark positioned at or before that start encloses it, so when that mark is
 * eventually recorded it would claim the span a second time; the overlap is
 * accumulated on the mark's `excluded` instead and subtracted there.
 *
 * The overlap, not the whole claim: a mark taken *inside* the claimed span
 * (three levels of nesting, or a markless record that reached back past one
 * mark but not another) only ever re-claims the part after its own position.
 *
 * Marks are returned updated rather than mutated — the caller persists them.
 * Pass the marks the record did not consume; the consumed one is deleted.
 */
export function withClaimExcluded(
  transcript: string,
  marks: Record<string, UsageMark>,
  claim: { from: { lastUuid?: string; consumed: number }; to: { lastUuid?: string; consumed: number } },
): Record<string, UsageMark> {
  const taskIds = Object.keys(marks);
  if (taskIds.length === 0) return marks;

  const codex = parseCodexUsage(transcript);
  if (codex.supported) {
    const positionTotals = (pos: { lastUuid?: string }) => {
      const parts = pos.lastUuid?.split(":");
      return parts?.[0] === "codex" && parts.length === 5
        ? { input: Number(parts[1]), output: Number(parts[2]), cacheReadInput: Number(parts[3]), cacheCreationInput: Number(parts[4]) }
        : zeroUsage();
    };
    const start = positionTotals(claim.from), end = positionTotals(claim.to);
    return Object.fromEntries(Object.entries(marks).map(([id, mark]) => {
      const from = {
        input: Math.max(start.input, mark.totals.input), output: Math.max(start.output, mark.totals.output),
        cacheReadInput: Math.max(start.cacheReadInput, mark.totals.cacheReadInput),
        cacheCreationInput: Math.max(start.cacheCreationInput, mark.totals.cacheCreationInput),
      };
      const total = (u: CountedTokenUsage) => u.input + u.output + u.cacheReadInput + u.cacheCreationInput;
      if (total(from) >= total(end)) return [id, mark];
      const spans = [...(mark.codexClaims ?? []), { from, to: end }].sort((a, b) => total(a.from) - total(b.from));
      const merged: NonNullable<UsageMark["codexClaims"]> = [];
      for (const span of spans) {
        const last = merged[merged.length - 1];
        if (last && total(span.from) <= total(last.to)) {
          if (total(span.to) > total(last.to)) last.to = span.to;
        } else merged.push({ ...span });
      }
      return [id, { ...mark, codexClaims: merged,
        excluded: merged.reduce((sum, span) => addUsage(sum, subtractUsage(span.to, span.from)), zeroUsage()),
        excludedMessages: codex.entries.filter((entry) => {
          const at = entry.uuid.split(":").slice(1).reduce((sum, n) => sum + Number(n), 0);
          return merged.some((span) => at > total(span.from) && at <= total(span.to));
        }).length }];
    }));
  }
  const entries = parseUsageEntries(transcript);
  const claimStart = resolvePosition(entries, claim.from).index;
  const claimEnd = resolvePosition(entries, claim.to).index;
  if (claimEnd <= claimStart) return marks;

  const updated: Record<string, UsageMark> = {};
  for (const taskId of taskIds) {
    const mark = marks[taskId];
    const markIndex = resolvePosition(entries, { lastUuid: mark.lastUuid, consumed: mark.consumed }).index;
    const overlapStart = Math.max(claimStart, markIndex);
    if (overlapStart >= claimEnd) {
      updated[taskId] = mark;
      continue;
    }
    const { totals } = sumUsage(entries.slice(overlapStart, claimEnd));
    updated[taskId] = {
      ...mark,
      excluded: addUsage(mark.excluded ?? zeroUsage(), totals),
      excludedMessages: (mark.excludedMessages ?? 0) + (claimEnd - overlapStart),
    };
  }
  return updated;
}

/**
 * The usage that appeared after `mark`, less whatever a record inside its
 * window already claimed.
 *
 * Exact when the mark's uuid is still in the transcript: the messages after it
 * are summed directly. When it is not (compaction rewrote the file, or the mark
 * was taken on an empty transcript), the fallback is arithmetic on the two
 * snapshots — now minus then, per class, clamped at zero — and `resynced`
 * says the number is approximate. Either way the result is computed from two
 * positions in the same file; no timestamp is consulted.
 *
 * `mark.excluded` comes off both paths. It is what {@link withClaimExcluded}
 * charged to this mark while it was outstanding, and leaving it in is the
 * double-count described in the module header.
 */
export function readUsageSinceMark(transcript: string, mark: UsageMark): MarkedUsageDelta {
  const entries = parseUsageEntries(transcript);
  const now = snapshotTranscriptUsage(transcript);

  let tokenUsage: CountedTokenUsage;
  let messages: number;
  let model: string | undefined;
  let resynced = false;

  const boundary = mark.lastUuid ? entries.findIndex((e) => e.uuid === mark.lastUuid) : -1;
  if (boundary !== -1) {
    const tail = entries.slice(boundary + 1);
    ({ totals: tokenUsage, model } = sumUsage(tail));
    messages = tail.length;
  } else if (!mark.lastUuid && mark.consumed === 0) {
    // Marked on an empty transcript: everything since is the task's.
    ({ totals: tokenUsage, model } = sumUsage(entries));
    messages = entries.length;
  } else {
    resynced = true;
    tokenUsage = subtractUsage(now.totals, mark.totals);
    messages = Math.max(0, now.messages - mark.consumed);
    model = now.model;
  }

  const excluded = mark.excluded ?? zeroUsage();
  const excludedMessages = Math.min(mark.excludedMessages ?? 0, messages);

  return {
    tokenUsage: subtractUsage(tokenUsage, excluded),
    messages: messages - excludedMessages,
    model,
    cursor: { lastUuid: now.lastUuid, consumed: now.messages,
      ...(parseCodexUsage(transcript).supported ? { totals: now.totals } : {}) },
    resynced,
    from: { lastUuid: mark.lastUuid, consumed: mark.consumed },
    to: { lastUuid: now.lastUuid, consumed: now.messages },
    excluded,
    excludedMessages,
  };
}

/**
 * Sum the usage that appeared after `cursor`.
 *
 * Takes the transcript's text rather than its path so the parsing is testable
 * without a filesystem, and so a caller that already has the bytes does not read
 * them twice.
 */
export function readUsageDelta(
  transcript: string,
  cursor: SessionUsageCursor,
  /**
   * Ignore messages older than this ISO timestamp.
   *
   * The cursor alone leaves one gap: the FIRST record in a session has no
   * watermark, so it claims everything the session spent before the work even
   * started. Measured while building this — a first record in a long session
   * claimed 549 messages and 127M cache-read tokens, four earlier tasks' spend
   * included. A caller that knows when its work began passes that, and the
   * window starts there instead of at the top of the transcript.
   *
   * Messages before the window are still marked consumed: they have been dealt
   * with — deliberately excluded — and must not resurface in the next record.
   */
  since?: string,
): SessionUsageDelta {
  const entries = parseUsageEntries(transcript);

  const codex = parseCodexUsage(transcript);
  if (codex.supported && cursor.totals && !since) {
    const now = snapshotTranscriptUsage(transcript);
    const found = entries.findIndex((e) => e.uuid === cursor.lastUuid);
    return {
      tokenUsage: subtractUsage(now.totals, cursor.totals),
      messages: found >= 0 ? entries.length - found - 1 : Math.max(0, entries.length - cursor.consumed),
      model: now.model,
      from: { lastUuid: cursor.lastUuid, consumed: cursor.consumed },
      cursor: { lastUuid: now.lastUuid, consumed: now.messages, totals: now.totals, marks: cursor.marks },
      resynced: found < 0,
    };
  }

  // Sidechain (subagent) messages are included deliberately — a subagent's tokens
  // are spend, and the task that launched it is what caused them.
  let startAt: number;
  let resynced = false;

  if (!cursor.lastUuid) {
    startAt = Math.min(cursor.consumed, entries.length);
  } else {
    const found = entries.findIndex((e) => e.uuid === cursor.lastUuid);
    if (found === -1) {
      resynced = true;
      startAt = Math.min(cursor.consumed, entries.length);
    } else {
      startAt = found + 1;
    }
  }

  const scanned = entries.slice(startAt);
  const sinceMs = since ? Date.parse(since) : Number.NaN;
  const fresh = Number.isNaN(sinceMs)
    ? scanned
    : scanned.filter((entry) => {
        // An entry with no parseable timestamp is kept: dropping it would lose
        // real spend on the strength of a missing field.
        const at = entry.timestamp ? Date.parse(entry.timestamp) : Number.NaN;
        return Number.isNaN(at) || at >= sinceMs;
      });

  const { totals: tokenUsage, model } = sumUsage(fresh);

  // The watermark follows everything SCANNED, not just what was claimed: a
  // message excluded by `since` has been dealt with, and leaving it behind the
  // watermark would hand it to the next record.
  const lastScanned = scanned.length > 0 ? scanned[scanned.length - 1] : undefined;

  return {
    tokenUsage,
    messages: fresh.length,
    model,
    // The window this record dealt with, `since` filtering included: an entry
    // excluded by `since` is still claimed in the sense that matters here —
    // the watermark moves past it, so no later record may have it either.
    from: { lastUuid: cursor.lastUuid, consumed: startAt },
    cursor: {
      // Hold the previous watermark when nothing was scanned, so a no-op record
      // does not move it and a later one still sees the right window. When
      // something WAS scanned but the tail entry carries no uuid, drop the uuid
      // watermark rather than keep the stale one: lastUuid takes precedence over
      // `consumed` on the next read, so a stale uuid would rewind the window and
      // re-claim everything scanned past it. (Walking back to the last entry
      // that HAS a uuid would be wrong the same way — the uuid-less entries
      // after it would be re-claimed.) With no uuid, `consumed` governs.
      lastUuid: lastScanned ? lastScanned.uuid : cursor.lastUuid,
      consumed: startAt + scanned.length,
      ...(codex.supported ? { totals: snapshotTranscriptUsage(transcript).totals } : {}),
      // Marks are the caller's to keep or consume; the delta does not touch them.
      marks: cursor.marks,
    },
    resynced,
  };
}

/**
 * Locate a session's transcript.
 *
 * Searches for the file rather than deriving the project directory's name. That
 * name is a lossy transform of the project path — separators, colons and
 * underscores all collapse to dashes, so `C:\…\Code_Projects\n-dx` becomes
 * `C--Users-…-Code-Projects-n-dx` — and reproducing it is guesswork that breaks
 * on the first path Claude Code encodes differently. Session ids are unique, so
 * the transcript can simply be looked for.
 *
 * Returns null when it cannot be found; a missing transcript must degrade to
 * "record without usage", never to a failed record.
 */
export async function resolveTranscriptPath(
  sessionId: string,
  opts: { home?: string; configDir?: string; codexHome?: string; vendor?: "claude" | "codex" } = {},
): Promise<string | null> {
  if (!sessionId || !isSafeSessionId(sessionId)) return null;

  if (opts.vendor === "codex") return findCodexTranscript(sessionId, opts.codexHome ?? process.env.CODEX_HOME ?? join(opts.home ?? homedir(), ".codex"));

  // CLAUDE_CONFIG_DIR relocates Claude Code's whole config tree, transcripts
  // included. A user who has set it and does not get it honoured here would
  // silently record zero tokens — the exact failure this module exists to
  // remove — so the environment is consulted before falling back to ~/.claude.
  const configDir =
    opts.configDir ??
    process.env.CLAUDE_CONFIG_DIR ??
    join(opts.home ?? homedir(), ".claude");
  const projectsDir = join(configDir, PROJECTS_SUBDIR);

  let projectDirs: string[];
  try {
    projectDirs = (await readdir(projectsDir, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    projectDirs = [];
  }

  const filename = `${sessionId}.jsonl`;
  for (const projectDir of projectDirs) {
    const candidate = join(projectsDir, projectDir, filename);
    try {
      // stat, not readFile: transcripts reach tens of MB, and the caller reads
      // the file itself — probing with a full read would do all that I/O twice.
      if ((await stat(candidate)).isFile()) return candidate;
    } catch {
      // Not in this project directory.
    }
  }

  return opts.vendor === "claude" || (opts.configDir && !opts.codexHome) ? null : findCodexTranscript(sessionId,
    opts.codexHome ?? process.env.CODEX_HOME ?? join(opts.home ?? homedir(), ".codex"));
}

/** Search only the documented rollout tree; never choose the latest other session. */
async function findCodexTranscript(sessionId: string, home: string): Promise<string | null> {
  async function search(dir: string, depth: number): Promise<string[]> {
    let children;
    try { children = await readdir(dir, { withFileTypes: true }); } catch { return []; }
    const matches: string[] = [];
    for (const child of children) {
      if (child.isDirectory() && depth > 0) matches.push(...await search(join(dir, child.name), depth - 1));
      else if (child.isFile() && child.name.startsWith("rollout-") && child.name.endsWith(`-${sessionId}.jsonl`)) matches.push(join(dir, child.name));
    }
    return matches;
  }
  for (const tree of ["sessions", "archived_sessions"]) {
    const matches = await search(join(home, tree), 3);
    if (matches.length > 1) return null; // ambiguous resumed files: require --transcript
    if (matches.length === 1) return matches[0];
  }
  return null;
}

/** Environment identity, with explicit overrides for wrappers and exports. */
export function assistedSession(flags: Record<string, string>): { id: string; vendor?: "claude" | "codex" } {
  const vendor = flags.vendor === "codex" || flags.vendor === "claude" ? flags.vendor : undefined;
  if (flags.session) return { id: flags.session, vendor };
  if (vendor === "codex" || (!vendor && process.env.CODEX_THREAD_ID)) return { id: process.env.CODEX_THREAD_ID || "", vendor: "codex" };
  return { id: process.env.CLAUDE_CODE_SESSION_ID || "", vendor: vendor ?? "claude" };
}

/** Inspect measurement availability without retaining transcript content. */
export function transcriptUsageStatus(transcript: string) {
  const codex = parseCodexUsage(transcript);
  return codex.supported
    ? { vendor: "codex" as const, status: codex.status, sessionId: codex.sessionId }
    : { vendor: "claude" as const, status: parseUsageEntries(transcript).length ? "complete" as const : "unavailable" as const };
}

/**
 * Whether a session id is safe to use as a filename.
 *
 * The id arrives from the environment and lands in a path, so it is checked
 * rather than trusted. Claude Code uses uuids; this allows that shape plus the
 * conservative extras a future format might add.
 */
function isSafeSessionId(sessionId: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(sessionId) && !sessionId.startsWith(".");
}

function cursorPath(henchDir: string, sessionId: string): string {
  if (!isSafeSessionId(sessionId)) {
    throw new Error(
      `Refusing to use session id "${sessionId}" as a filename — it must contain only letters, digits, dot, dash or underscore.`,
    );
  }
  return join(henchDir, CURSOR_SUBDIR, `${sessionId}.json`);
}

/** Read a session's watermark. An absent or unreadable one reads as empty. */
export async function loadUsageCursor(
  henchDir: string,
  sessionId: string,
): Promise<SessionUsageCursor> {
  const path = cursorPath(henchDir, sessionId);
  try {
    const parsed = JSON.parse(await readFile(path, "utf-8")) as Partial<SessionUsageCursor>;
    const marks = readMarks(parsed.marks);
    return {
      lastUuid: typeof parsed.lastUuid === "string" ? parsed.lastUuid : undefined,
      consumed: numeric(parsed.consumed),
      ...(parsed.usagePartial === true ? { usagePartial: true } : {}),
      ...(parsed.totals ? { totals: readUsageFields(parsed.totals) } : {}),
      ...(marks ? { marks } : {}),
    };
  } catch {
    // Losing a watermark costs accuracy on one record; throwing would cost the
    // record, which is the thing being audited.
    return EMPTY_CURSOR;
  }
}

/** Coerce an untrusted object into a full token-usage record. */
function readUsageFields(raw: unknown): CountedTokenUsage {
  const fields = (raw ?? {}) as Partial<CountedTokenUsage>;
  const usage: CountedTokenUsage = {
    input: numeric(fields.input),
    output: numeric(fields.output),
    cacheCreationInput: numeric(fields.cacheCreationInput),
    cacheReadInput: numeric(fields.cacheReadInput),
  };
  // Absent in cursor files written before the 1-hour share was recorded.
  addCacheWrite1h(usage, numeric(fields.cacheCreation1hInput));
  return usage;
}

/** Validate the marks map of a cursor file; malformed entries are dropped, not fatal. */
function readMarks(raw: unknown): Record<string, UsageMark> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const marks: Record<string, UsageMark> = {};
  for (const [task, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const m = value as Partial<UsageMark>;
    marks[task] = {
      task,
      ...(m.usagePartial === true ? { usagePartial: true } : {}),
      at: typeof m.at === "string" ? m.at : "",
      lastUuid: typeof m.lastUuid === "string" ? m.lastUuid : undefined,
      consumed: numeric(m.consumed),
      totals: readUsageFields(m.totals),
      // Absent in cursor files written before nested marks were accounted for.
      ...(Array.isArray(m.codexClaims) ? { codexClaims: m.codexClaims.filter((s) => s && s.from && s.to).map((s) => ({ from: readUsageFields(s.from), to: readUsageFields(s.to) })) } : {}),
      ...(m.excluded ? { excluded: readUsageFields(m.excluded) } : {}),
      ...(m.excludedMessages ? { excludedMessages: numeric(m.excludedMessages) } : {}),
    };
  }
  return Object.keys(marks).length > 0 ? marks : undefined;
}

/**
 * Record a start-of-task mark in the session's cursor file. Re-marking the same
 * task overwrites — a restarted task starts where it restarted.
 */
export async function saveUsageMark(henchDir: string, sessionId: string, mark: UsageMark): Promise<void> {
  const cursor = await loadUsageCursor(henchDir, sessionId);
  await saveUsageCursor(henchDir, sessionId, {
    ...cursor,
    marks: { ...(cursor.marks ?? {}), [mark.task]: mark },
  });
}

/** Persist a session's watermark. */
export async function saveUsageCursor(
  henchDir: string,
  sessionId: string,
  cursor: SessionUsageCursor,
): Promise<void> {
  const path = cursorPath(henchDir, sessionId);
  await mkdir(join(henchDir, CURSOR_SUBDIR), { recursive: true });
  await writeFile(path, `${JSON.stringify(cursor, null, 2)}\n`, "utf-8");
}

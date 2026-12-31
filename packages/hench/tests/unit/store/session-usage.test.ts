import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  readUsageDelta,
  readUsageSinceMark,
  resolveTranscriptPath,
  loadUsageCursor,
  saveUsageCursor,
  saveUsageMark,
  snapshotTranscriptUsage,
  takeUsageMark,
  withClaimExcluded,
  EMPTY_CURSOR,
} from "../../../src/store/session-usage.js";

/**
 * Reading an assisted run's own token usage out of the Claude Code transcript.
 *
 * Claude Code does not hand a skill its token counts, but it does write them:
 * every assistant message in the session transcript carries a `usage` object.
 * `CLAUDE_CODE_SESSION_ID` is exported to tools and names the transcript file, so
 * the numbers are readable rather than unknowable.
 *
 * The delta is what matters. One Claude Code session routinely completes several
 * tasks — the session this was built in completed four — so attributing the
 * session TOTAL per record would count the same tokens once per task. Each record
 * therefore takes only what accumulated since the last one, tracked by a cursor.
 */

/** One transcript line, in the shape Claude Code writes. */
function assistantLine(
  uuid: string,
  usage: Partial<{
    input_tokens: number;
    output_tokens: number;
    cache_creation_input_tokens: number;
    cache_read_input_tokens: number;
  }>,
  extra: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    type: "assistant",
    uuid,
    timestamp: new Date(0).toISOString(),
    message: { model: "claude-opus-5", usage, ...(extra.message as object | undefined) },
    ...extra,
  });
}

/** A line with no usage — user turns and tool results look like this. */
function userLine(uuid: string): string {
  return JSON.stringify({ type: "user", uuid, message: { content: "hi" } });
}

/**
 * One transcript line for a message that spans several content blocks.
 *
 * Claude Code writes one line per block and repeats the finished message —
 * `usage` and all — on every one of them. The lines are distinct entries with
 * distinct uuids; only `message.id` says they are the same turn.
 */
function blockLine(
  uuid: string,
  messageId: string,
  usage: Partial<{
    input_tokens: number;
    output_tokens: number;
    cache_creation_input_tokens: number;
    cache_read_input_tokens: number;
  }>,
): string {
  return JSON.stringify({
    type: "assistant",
    uuid,
    timestamp: new Date(0).toISOString(),
    message: { id: messageId, model: "claude-opus-5", usage },
  });
}

describe("content-block repeats", () => {
  it("counts a multi-block message once", () => {
    // Four lines, one turn. Summing them line by line is what put 23.5M
    // cache-read tokens on a task that read 5.5M.
    const usage = {
      input_tokens: 2,
      output_tokens: 7,
      cache_creation_input_tokens: 34_530,
      cache_read_input_tokens: 29_573,
    };
    const transcript = [
      blockLine("l1", "msg_01", usage),
      blockLine("l2", "msg_01", usage),
      blockLine("l3", "msg_01", usage),
      blockLine("l4", "msg_01", usage),
    ].join("\n");

    const delta = readUsageDelta(transcript, EMPTY_CURSOR);

    expect(delta.tokenUsage).toEqual({
      input: 2,
      output: 7,
      cacheCreationInput: 34_530,
      cacheReadInput: 29_573,
    });
  });

  it("still counts distinct messages separately", () => {
    const transcript = [
      blockLine("l1", "msg_01", { input_tokens: 1, output_tokens: 10 }),
      blockLine("l2", "msg_01", { input_tokens: 1, output_tokens: 10 }),
      blockLine("l3", "msg_02", { input_tokens: 2, output_tokens: 20 }),
    ].join("\n");

    const delta = readUsageDelta(transcript, EMPTY_CURSOR);

    expect(delta.tokenUsage.input).toBe(3);
    expect(delta.tokenUsage.output).toBe(30);
  });

  it("keeps repeats addressable so cursors still land on them", () => {
    // Repeats are flagged, not dropped: the cursor addresses positions by the
    // per-line uuid, so removing lines would move every boundary and
    // invalidate cursor files already on disk.
    const transcript = [
      blockLine("l1", "msg_01", { output_tokens: 10 }),
      blockLine("l2", "msg_01", { output_tokens: 10 }),
      blockLine("l3", "msg_02", { output_tokens: 20 }),
    ].join("\n");

    const delta = readUsageDelta(transcript, { lastUuid: "l2", consumed: 2 });

    expect(delta.resynced).toBe(false);
    expect(delta.tokenUsage.output).toBe(20);
  });

  it("counts a straddling message in the segment holding its first block", () => {
    // msg_01's blocks sit on both sides of the cursor. The earlier record
    // already claimed that turn, so the later one must not claim it again.
    const transcript = [
      blockLine("l1", "msg_01", { output_tokens: 10 }),
      blockLine("l2", "msg_01", { output_tokens: 10 }),
      blockLine("l3", "msg_02", { output_tokens: 20 }),
    ].join("\n");

    const delta = readUsageDelta(transcript, { lastUuid: "l1", consumed: 1 });

    expect(delta.tokenUsage.output).toBe(20);
  });

  it("reports the whole transcript's distinct usage in a snapshot", () => {
    const transcript = [
      blockLine("l1", "msg_01", { output_tokens: 10 }),
      blockLine("l2", "msg_01", { output_tokens: 10 }),
      blockLine("l3", "msg_01", { output_tokens: 10 }),
    ].join("\n");

    const snapshot = snapshotTranscriptUsage(transcript);

    expect(snapshot.totals.output).toBe(10);
    // Positions still count lines — that is what the cursor addresses.
    expect(snapshot.messages).toBe(3);
    expect(snapshot.lastUuid).toBe("l3");
    expect(snapshot.model).toBe("claude-opus-5");
  });
});

describe("readUsageDelta", () => {
  it("maps the four usage fields onto TokenUsage", () => {
    const transcript = [
      assistantLine("a", {
        input_tokens: 3,
        output_tokens: 100,
        cache_creation_input_tokens: 50,
        cache_read_input_tokens: 9000,
      }),
    ].join("\n");

    const delta = readUsageDelta(transcript, EMPTY_CURSOR);

    expect(delta.tokenUsage).toEqual({
      input: 3,
      output: 100,
      cacheCreationInput: 50,
      cacheReadInput: 9000,
    });
    expect(delta.messages).toBe(1);
    expect(delta.model).toBe("claude-opus-5");
  });

  it("sums across messages and treats missing fields as zero", () => {
    const transcript = [
      assistantLine("a", { input_tokens: 1, output_tokens: 10 }),
      assistantLine("b", { output_tokens: 5, cache_read_input_tokens: 7 }),
    ].join("\n");

    const delta = readUsageDelta(transcript, EMPTY_CURSOR);

    expect(delta.tokenUsage).toEqual({
      input: 1,
      output: 15,
      cacheCreationInput: 0,
      cacheReadInput: 7,
    });
  });

  it("ignores lines with no usage, and lines that do not parse", () => {
    const transcript = [
      userLine("u1"),
      "{ not json",
      "",
      assistantLine("a", { output_tokens: 4 }),
      JSON.stringify({ type: "assistant", uuid: "b", message: { model: "m" } }), // no usage
    ].join("\n");

    const delta = readUsageDelta(transcript, EMPTY_CURSOR);

    // A truncated final line is normal: the transcript is appended to while the
    // session runs, so a read can land mid-write.
    expect(delta.messages).toBe(1);
    expect(delta.tokenUsage.output).toBe(4);
  });

  it("counts only what arrived after the cursor", () => {
    const first = [
      assistantLine("a", { output_tokens: 10 }),
      assistantLine("b", { output_tokens: 20 }),
    ].join("\n");

    const firstDelta = readUsageDelta(first, EMPTY_CURSOR);
    expect(firstDelta.tokenUsage.output).toBe(30);

    // Session continues; the same transcript grows.
    const second = [first, assistantLine("c", { output_tokens: 5 })].join("\n");
    const secondDelta = readUsageDelta(second, firstDelta.cursor);

    // 5, not 35. This is the whole point: two records in one session must not
    // both claim the tokens the first one already accounted for.
    expect(secondDelta.tokenUsage.output).toBe(5);
    expect(secondDelta.messages).toBe(1);
  });

  it("advances the cursor to the last message it attributed", () => {
    const transcript = [
      assistantLine("a", { output_tokens: 1 }),
      assistantLine("b", { output_tokens: 1 }),
    ].join("\n");

    const delta = readUsageDelta(transcript, EMPTY_CURSOR);

    expect(delta.cursor).toEqual({ lastUuid: "b", consumed: 2 });
  });

  it("reports a zero delta, and holds the cursor, when nothing is new", () => {
    const transcript = assistantLine("a", { output_tokens: 9 });
    const first = readUsageDelta(transcript, EMPTY_CURSOR);

    const again = readUsageDelta(transcript, first.cursor);

    expect(again.messages).toBe(0);
    expect(again.tokenUsage).toEqual({ input: 0, output: 0, cacheCreationInput: 0, cacheReadInput: 0 });
    expect(again.cursor).toEqual(first.cursor);
    expect(again.resynced).toBe(false);
  });

  it("falls back to a count-based skip when the cursor's message is gone", () => {
    // Transcripts are rewritten on compaction, so a remembered uuid can vanish.
    // Re-summing from the top would double-count everything already recorded, so
    // the count is used instead and the caller is told the cursor was resynced.
    const rewritten = [
      assistantLine("x", { output_tokens: 100 }),
      assistantLine("y", { output_tokens: 200 }),
      assistantLine("z", { output_tokens: 7 }),
    ].join("\n");

    const delta = readUsageDelta(rewritten, { lastUuid: "vanished", consumed: 2 });

    expect(delta.resynced).toBe(true);
    expect(delta.tokenUsage.output).toBe(7);
    expect(delta.cursor).toEqual({ lastUuid: "z", consumed: 3 });
  });

  it("does not rewind the watermark when the newest scanned message has no uuid", () => {
    // uuid is typed optional and the transcript is untrusted JSON. Keeping the
    // OLD lastUuid while `consumed` advances past it makes the next read start
    // over from the stale uuid — lastUuid takes precedence over `consumed` — so
    // everything between the two is claimed twice. With no uuid at the tail the
    // uuid watermark must be dropped so the count governs.
    const uuidless = (output: number) =>
      JSON.stringify({
        type: "assistant",
        message: { model: "claude-opus-5", usage: { output_tokens: output } },
      });

    const r1 = readUsageDelta(assistantLine("u1", { output_tokens: 10 }), EMPTY_CURSOR);
    expect(r1.cursor).toEqual({ lastUuid: "u1", consumed: 1 });

    const grown = [assistantLine("u1", { output_tokens: 10 }), uuidless(20), uuidless(30)].join(
      "\n",
    );
    const r2 = readUsageDelta(grown, r1.cursor);
    expect(r2.tokenUsage.output).toBe(50);
    expect(r2.cursor.lastUuid).toBeUndefined();
    expect(r2.cursor.consumed).toBe(3);

    const r3 = readUsageDelta(
      [grown, assistantLine("u2", { output_tokens: 7 })].join("\n"),
      r2.cursor,
    );
    // 7, not 57: the 50 uuid-less tokens r2 already claimed must not resurface.
    expect(r3.tokenUsage.output).toBe(7);
    expect(r3.cursor).toEqual({ lastUuid: "u2", consumed: 4 });
  });

  describe("window start", () => {
    /** A message stamped at a known time. */
    function at(uuid: string, iso: string, output: number): string {
      return JSON.stringify({
        type: "assistant",
        uuid,
        timestamp: iso,
        message: { model: "claude-opus-5", usage: { output_tokens: output } },
      });
    }

    it("ignores spend from before the work started", () => {
      // The gap the cursor cannot close: a first record in an established
      // session would otherwise claim everything spent before it began.
      const transcript = [
        at("old", "2026-08-20T10:00:00.000Z", 1000),
        at("new", "2026-08-20T12:00:00.000Z", 7),
      ].join("\n");

      const delta = readUsageDelta(transcript, EMPTY_CURSOR, "2026-08-20T11:00:00.000Z");

      expect(delta.tokenUsage.output).toBe(7);
      expect(delta.messages).toBe(1);
    });

    it("marks excluded messages consumed so the next record cannot claim them", () => {
      const transcript = [
        at("old", "2026-08-20T10:00:00.000Z", 1000),
        at("new", "2026-08-20T12:00:00.000Z", 7),
      ].join("\n");

      const first = readUsageDelta(transcript, EMPTY_CURSOR, "2026-08-20T11:00:00.000Z");
      const second = readUsageDelta(transcript, first.cursor);

      expect(first.cursor.consumed).toBe(2);
      expect(second.messages).toBe(0);
      expect(second.tokenUsage.output).toBe(0);
    });

    it("keeps messages whose timestamp is missing or unparseable", () => {
      // Dropping real spend on the strength of a missing field would be the
      // worse error of the two.
      const transcript = [
        // No timestamp field at all, and one that cannot be parsed.
        JSON.stringify({
          type: "assistant",
          uuid: "no-stamp",
          message: { usage: { output_tokens: 5 } },
        }),
        JSON.stringify({
          type: "assistant",
          uuid: "bad-stamp",
          timestamp: "not-a-date",
          message: { usage: { output_tokens: 3 } },
        }),
      ].join("\n");

      expect(readUsageDelta(transcript, EMPTY_CURSOR, "2026-08-20T11:00:00.000Z").tokenUsage.output).toBe(8);
    });

    it("ignores an unparseable window start rather than dropping everything", () => {
      const transcript = at("a", "2026-08-20T12:00:00.000Z", 9);

      expect(readUsageDelta(transcript, EMPTY_CURSOR, "whenever").tokenUsage.output).toBe(9);
    });
  });

  it("counts subagent turns, which are spend like any other", () => {
    const transcript = [
      assistantLine("a", { output_tokens: 10 }),
      assistantLine("b", { output_tokens: 40 }, { isSidechain: true }),
    ].join("\n");

    expect(readUsageDelta(transcript, EMPTY_CURSOR).tokenUsage.output).toBe(50);
  });

  it("reports the most recent model when the session switched models", () => {
    const transcript = [
      assistantLine("a", { output_tokens: 1 }, { message: { model: "claude-sonnet-5", usage: {} } }),
      assistantLine("b", { output_tokens: 1 }),
    ].join("\n");

    // The record carries one model field; the latest is the least misleading
    // choice, and the per-message detail stays in the transcript.
    expect(readUsageDelta(transcript, EMPTY_CURSOR).model).toBe("claude-opus-5");
  });
});

describe("resolveTranscriptPath", () => {
  let home: string;
  let savedConfigDir: string | undefined;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "session-usage-home-"));
    // The harness gives the worker its own CLAUDE_CONFIG_DIR, which outranks
    // `home`. These tests resolve through `home` unless they set it themselves.
    savedConfigDir = process.env.CLAUDE_CONFIG_DIR;
    delete process.env.CLAUDE_CONFIG_DIR;
  });

  afterEach(async () => {
    if (savedConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = savedConfigDir;
    await rm(home, { recursive: true, force: true });
  });

  it("finds the transcript without having to derive the project slug", async () => {
    // The slug is a lossy transform of the project path (separators, colons and
    // underscores all collapse to dashes), so reproducing it is guesswork.
    // Session ids are unique, so the file is found by searching for it instead.
    const projectDir = join(home, ".claude", "projects", "C--Users-someone-Code-Projects-n-dx");
    await mkdir(projectDir, { recursive: true });
    await writeFile(join(projectDir, "session-abc.jsonl"), "", "utf-8");

    const found = await resolveTranscriptPath("session-abc", { home });

    expect(found).toBe(join(projectDir, "session-abc.jsonl"));
  });

  it("returns null when there is no transcript for the session", async () => {
    await mkdir(join(home, ".claude", "projects", "some-project"), { recursive: true });

    expect(await resolveTranscriptPath("session-missing", { home })).toBe(null);
  });

  it("returns null rather than throwing when no projects directory exists", async () => {
    expect(await resolveTranscriptPath("session-abc", { home })).toBe(null);
  });

  it("honours an explicit config directory", async () => {
    // CLAUDE_CONFIG_DIR relocates the whole tree.
    const configDir = join(home, "elsewhere");
    const projectDir = join(configDir, "projects", "proj");
    await mkdir(projectDir, { recursive: true });
    await writeFile(join(projectDir, "s1.jsonl"), "", "utf-8");

    expect(await resolveTranscriptPath("s1", { home, configDir })).toBe(join(projectDir, "s1.jsonl"));
  });

  it("honours CLAUDE_CONFIG_DIR when no explicit config directory is given", async () => {
    // record.ts calls resolveTranscriptPath with no opts, so a user who has
    // relocated their config tree gets found only if the env var is consulted
    // here. Missing it degrades to "no transcript" and a silent zero-token
    // record — the failure this feature exists to remove.
    const configDir = join(home, "relocated");
    const projectDir = join(configDir, "projects", "proj");
    await mkdir(projectDir, { recursive: true });
    await writeFile(join(projectDir, "s2.jsonl"), "", "utf-8");

    const previous = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = configDir;
    try {
      expect(await resolveTranscriptPath("s2", { home })).toBe(join(projectDir, "s2.jsonl"));

      // An explicit configDir still wins over the environment.
      const explicit = join(home, "explicit");
      const explicitProject = join(explicit, "projects", "proj");
      await mkdir(explicitProject, { recursive: true });
      await writeFile(join(explicitProject, "s3.jsonl"), "", "utf-8");
      expect(await resolveTranscriptPath("s3", { home, configDir: explicit })).toBe(
        join(explicitProject, "s3.jsonl"),
      );
    } finally {
      if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = previous;
    }
  });
});

describe("usage cursor persistence", () => {
  let henchDir: string;

  beforeEach(async () => {
    henchDir = await mkdtemp(join(tmpdir(), "session-usage-hench-"));
  });

  afterEach(async () => {
    await rm(henchDir, { recursive: true, force: true });
  });

  it("starts empty for a session it has never seen", async () => {
    expect(await loadUsageCursor(henchDir, "brand-new")).toEqual(EMPTY_CURSOR);
  });

  it("round-trips a cursor", async () => {
    await saveUsageCursor(henchDir, "s1", { lastUuid: "abc", consumed: 12 });

    expect(await loadUsageCursor(henchDir, "s1")).toEqual({ lastUuid: "abc", consumed: 12 });
  });

  it("keeps cursors separate per session", async () => {
    await saveUsageCursor(henchDir, "s1", { lastUuid: "a", consumed: 1 });
    await saveUsageCursor(henchDir, "s2", { lastUuid: "b", consumed: 2 });

    expect(await loadUsageCursor(henchDir, "s1")).toEqual({ lastUuid: "a", consumed: 1 });
    expect(await loadUsageCursor(henchDir, "s2")).toEqual({ lastUuid: "b", consumed: 2 });
  });

  it("treats an unreadable cursor as empty rather than failing the record", async () => {
    // Losing a cursor costs accuracy on one record. Throwing would cost the
    // record itself, which is the thing being audited.
    await mkdir(join(henchDir, "usage-cursors"), { recursive: true });
    await writeFile(join(henchDir, "usage-cursors", "s1.json"), "{ truncated", "utf-8");

    expect(await loadUsageCursor(henchDir, "s1")).toEqual(EMPTY_CURSOR);
  });

  it("rejects a session id that would escape the cursor directory", async () => {
    // The id arrives from the environment, and it lands in a filename.
    await expect(saveUsageCursor(henchDir, "../escape", { consumed: 1 })).rejects.toThrow(
      /session id/i,
    );
    await expect(loadUsageCursor(henchDir, "../escape")).rejects.toThrow(/session id/i);
  });
});

describe("usage marks", () => {
  const u = (output: number, cacheRead = 0) => ({
    input_tokens: 1, output_tokens: output, cache_creation_input_tokens: 2, cache_read_input_tokens: cacheRead,
  });

  it("snapshotTranscriptUsage sums the whole transcript and reports its end", () => {
    const transcript = [assistantLine("a", u(100, 5000)), userLine("x"), assistantLine("b", u(50))].join("\n");
    expect(snapshotTranscriptUsage(transcript)).toEqual({
      totals: { input: 2, output: 150, cacheCreationInput: 4, cacheReadInput: 5000 },
      messages: 2,
      lastUuid: "b",
      model: "claude-opus-5",
    });
    expect(snapshotTranscriptUsage("")).toEqual({ totals: { input: 0, output: 0, cacheCreationInput: 0, cacheReadInput: 0 }, messages: 0, lastUuid: undefined, model: undefined });
  });

  it("takeUsageMark records the position and cumulative totals under the task", () => {
    const mark = takeUsageMark([assistantLine("a", u(100))].join("\n"), "T1", "2026-09-16T09:00:00Z");
    expect(mark).toEqual({
      task: "T1", at: "2026-09-16T09:00:00Z", lastUuid: "a", consumed: 1,
      totals: { input: 1, output: 100, cacheCreationInput: 2, cacheReadInput: 0 },
    });
  });

  it("readUsageSinceMark is exact when the marked message is still there", () => {
    const before = [assistantLine("a", u(100, 9000)), assistantLine("b", u(50, 9000))].join("\n");
    const mark = takeUsageMark(before, "T1");
    const after = [before, assistantLine("c", u(7, 500)), assistantLine("d", u(3, 500))].join("\n");

    const delta = readUsageSinceMark(after, mark);
    expect(delta.tokenUsage).toEqual({ input: 2, output: 10, cacheCreationInput: 4, cacheReadInput: 1000 });
    expect(delta.messages).toBe(2);
    expect(delta.resynced).toBe(false);
    expect(delta.from).toEqual({ lastUuid: "b", consumed: 2 });
    expect(delta.to).toEqual({ lastUuid: "d", consumed: 4 });
    expect(delta.cursor).toEqual({ lastUuid: "d", consumed: 4 });
  });

  it("readUsageSinceMark is zero, not negative, when nothing followed the mark", () => {
    const transcript = [assistantLine("a", u(100))].join("\n");
    const delta = readUsageSinceMark(transcript, takeUsageMark(transcript, "T1"));
    expect(delta.tokenUsage).toEqual({ input: 0, output: 0, cacheCreationInput: 0, cacheReadInput: 0 });
    expect(delta.messages).toBe(0);
  });

  it("a mark on an empty transcript claims everything that followed", () => {
    const mark = takeUsageMark("", "T1");
    const delta = readUsageSinceMark([assistantLine("a", u(5)), assistantLine("b", u(6))].join("\n"), mark);
    expect(delta.tokenUsage.output).toBe(11);
    expect(delta.messages).toBe(2);
    expect(delta.resynced).toBe(false);
  });

  /**
   * Nested marks. A record consumed inside an outstanding mark's window is
   * charged to that mark, so the mark's own record claims its window minus the
   * inner one — not the whole thing a second time.
   */
  describe("withClaimExcluded", () => {
    const transcript = ["a", "b", "c", "d", "e"].map((id, i) => assistantLine(id, u(10 * (i + 1)))).join("\n");

    it("charges only the part of a claim that falls inside the mark's window", () => {
      // Mark after b; a record claims c..e. All three are inside the window.
      const mark = takeUsageMark([assistantLine("a", u(10)), assistantLine("b", u(20))].join("\n"), "T1");
      const [updated] = Object.values(
        withClaimExcluded(transcript, { T1: mark }, { from: { lastUuid: "b", consumed: 2 }, to: { lastUuid: "e", consumed: 5 } }),
      );
      expect(updated.excludedMessages).toBe(3);
      expect(updated.excluded!.output).toBe(30 + 40 + 50);
    });

    it("ignores a claim that ended before the mark was taken", () => {
      const mark = takeUsageMark(transcript, "T1"); // after e
      const [updated] = Object.values(
        withClaimExcluded(transcript, { T1: mark }, { from: { consumed: 0 }, to: { lastUuid: "b", consumed: 2 } }),
      );
      expect(updated.excluded).toBeUndefined();
      expect(updated.excludedMessages).toBeUndefined();
    });

    it("charges only the overlap when the mark sits inside the claimed span", () => {
      // Three levels: a claim spanning b..e, against a mark taken after c.
      const mark = takeUsageMark(["a", "b", "c"].map((id, i) => assistantLine(id, u(10 * (i + 1)))).join("\n"), "T1");
      const [updated] = Object.values(
        withClaimExcluded(transcript, { T1: mark }, { from: { lastUuid: "a", consumed: 1 }, to: { lastUuid: "e", consumed: 5 } }),
      );
      expect(updated.excludedMessages).toBe(2);
      expect(updated.excluded!.output).toBe(40 + 50);
    });

    it("accumulates across several inner records", () => {
      const mark = takeUsageMark(assistantLine("a", u(10)), "T1");
      const once = withClaimExcluded(transcript, { T1: mark }, { from: { lastUuid: "a", consumed: 1 }, to: { lastUuid: "c", consumed: 3 } });
      const twice = withClaimExcluded(transcript, once, { from: { lastUuid: "c", consumed: 3 }, to: { lastUuid: "e", consumed: 5 } });
      expect(twice.T1.excludedMessages).toBe(4);
      expect(twice.T1.excluded!.output).toBe(20 + 30 + 40 + 50);
    });

    it("readUsageSinceMark subtracts what was charged to the mark", () => {
      const mark = takeUsageMark(assistantLine("a", u(10)), "T1");
      const charged = withClaimExcluded(transcript, { T1: mark }, { from: { lastUuid: "b", consumed: 2 }, to: { lastUuid: "d", consumed: 4 } });

      const delta = readUsageSinceMark(transcript, charged.T1);
      // Window is b..e; c and d were claimed by the inner record.
      expect(delta.messages).toBe(2);
      expect(delta.tokenUsage.output).toBe(20 + 50);
      expect(delta.excludedMessages).toBe(2);
      expect(delta.from).toEqual({ lastUuid: "a", consumed: 1 });
    });

    it("leaves an unnested mark's delta exactly as it was", () => {
      const mark = takeUsageMark(assistantLine("a", u(10)), "T1");
      const delta = readUsageSinceMark(transcript, mark);
      expect(delta.messages).toBe(4);
      expect(delta.tokenUsage.output).toBe(20 + 30 + 40 + 50);
      expect(delta.excludedMessages).toBe(0);
      expect(delta.excluded).toEqual({ input: 0, output: 0, cacheCreationInput: 0, cacheReadInput: 0 });
    });

    it("never reports negative usage when an exclusion outruns the window", () => {
      // A compacted transcript can leave a mark charged more than its window
      // now holds. Zero, not a negative number.
      const mark = {
        ...takeUsageMark(assistantLine("a", u(10)), "T1"),
        excluded: { input: 9999, output: 9999, cacheCreationInput: 9999, cacheReadInput: 9999 },
        excludedMessages: 9999,
      };
      const delta = readUsageSinceMark(transcript, mark);
      expect(delta.tokenUsage).toEqual({ input: 0, output: 0, cacheCreationInput: 0, cacheReadInput: 0 });
      expect(delta.messages).toBe(0);
    });

    it("survives a cursor-file round trip", async () => {
      const henchDir = await mkdtemp(join(tmpdir(), "hench-excluded-"));
      try {
        const mark = takeUsageMark(assistantLine("a", u(10)), "T1");
        const charged = withClaimExcluded(transcript, { T1: mark }, { from: { lastUuid: "a", consumed: 1 }, to: { lastUuid: "c", consumed: 3 } });
        await saveUsageCursor(henchDir, "s1", { consumed: 3, marks: charged });

        const loaded = await loadUsageCursor(henchDir, "s1");
        expect(loaded.marks!.T1.excludedMessages).toBe(2);
        expect(loaded.marks!.T1.excluded!.output).toBe(20 + 30);
      } finally {
        await rm(henchDir, { recursive: true, force: true });
      }
    });
  });

  it("falls back to snapshot arithmetic, clamped at zero, when the marked message is gone", () => {
    const mark = takeUsageMark([assistantLine("a", u(100, 700)), assistantLine("b", u(50, 700))].join("\n"), "T1");
    // Rewritten: fewer cache reads than at mark time, more output.
    const rewritten = [assistantLine("z", u(160, 100)), assistantLine("c", u(7, 100))].join("\n");
    const delta = readUsageSinceMark(rewritten, mark);
    expect(delta.resynced).toBe(true);
    expect(delta.tokenUsage).toEqual({ input: 0, output: 17, cacheCreationInput: 0, cacheReadInput: 0 });
    expect(delta.messages).toBe(0);
  });

  describe("1-hour cache writes", () => {
    /** `writes` cache-write tokens, `oneHour` of them kept for 1 hour. */
    const line = (uuid: string, writes: number, oneHour: number) => assistantLine(uuid, {
      output_tokens: 1,
      cache_creation_input_tokens: writes,
      ...{ cache_creation: { ephemeral_5m_input_tokens: writes - oneHour, ephemeral_1h_input_tokens: oneHour } },
    });
    const usage = (output: number, cacheCreationInput: number, cacheCreation1hInput?: number) => ({
      input: 0, output, cacheCreationInput, cacheReadInput: 0,
      ...(cacheCreation1hInput ? { cacheCreation1hInput } : {}),
    });
    const before = [line("a", 100, 100), line("b", 50, 0)];
    const all = [...before, line("c", 30, 30), line("d", 20, 0)].join("\n");
    const mark = takeUsageMark(before.join("\n"), "T1", "t1");

    it("snapshots the share and claims only what followed the mark", () => {
      expect(mark.totals).toEqual(usage(2, 150, 100));
      expect(readUsageSinceMark(all, mark).tokenUsage).toEqual(usage(2, 50, 30));
      expect(readUsageDelta(all, { lastUuid: "b", consumed: 2 }).tokenUsage).toEqual(usage(2, 50, 30));
    });

    it("caps each message's share at its own writes, whatever the message order", () => {
      const lines = [line("a", 100, 0), line("b", 10, 110)];
      for (const ordered of [lines, [...lines].reverse()]) {
        expect(snapshotTranscriptUsage(ordered.join("\n")).totals).toEqual(usage(2, 110, 10));
      }
    });

    it("takes a nested record's share off the enclosing mark", () => {
      const marks = withClaimExcluded(all, { T1: mark }, {
        from: { lastUuid: "b", consumed: 2 }, to: { lastUuid: "c", consumed: 3 },
      });
      expect(marks.T1.excluded).toEqual(usage(1, 30, 30));
      expect(readUsageSinceMark(all, marks.T1).tokenUsage).toEqual(usage(1, 20));
    });

    it("subtracts the share when the marked message is gone", () => {
      const delta = readUsageSinceMark(all, { ...mark, lastUuid: "gone" });
      expect(delta.resynced).toBe(true);
      expect(delta.tokenUsage).toEqual(usage(2, 50, 30));
    });

    it("loads a mark saved without the share, with the same counts and never more share than writes", async () => {
      const henchDir = await mkdtemp(join(tmpdir(), "hench-marks-"));
      try {
        await mkdir(join(henchDir, "usage-cursors"), { recursive: true });
        const old = { ...mark, totals: usage(2, 150), excluded: usage(1, 30) };
        await writeFile(
          join(henchDir, "usage-cursors", "old.json"),
          JSON.stringify({ lastUuid: "b", consumed: 2, marks: { T1: old } }),
          "utf-8",
        );
        const cursor = await loadUsageCursor(henchDir, "old");
        expect(cursor.marks!.T1).toEqual(old);
        expect(readUsageDelta(all, cursor).tokenUsage).toEqual(usage(2, 50, 30));

        for (const saved of [cursor.marks!.T1, { ...cursor.marks!.T1, lastUuid: "gone" }]) {
          const { tokenUsage } = readUsageSinceMark(all, saved);
          expect(tokenUsage).toMatchObject(usage(1, 20));
          expect(tokenUsage.cacheCreation1hInput ?? 0).toBeLessThanOrEqual(20);
        }
      } finally {
        await rm(henchDir, { recursive: true, force: true });
      }
    });

    it("round-trips the share through the cursor file", async () => {
      const henchDir = await mkdtemp(join(tmpdir(), "hench-marks-"));
      try {
        await saveUsageMark(henchDir, "s1", mark);
        expect((await loadUsageCursor(henchDir, "s1")).marks!.T1).toEqual(mark);
      } finally {
        await rm(henchDir, { recursive: true, force: true });
      }
    });
  });

  describe("persistence", () => {
    let henchDir: string;
    beforeEach(async () => { henchDir = await mkdtemp(join(tmpdir(), "hench-marks-")); });
    afterEach(async () => { await rm(henchDir, { recursive: true, force: true }); });

    it("saveUsageMark keeps the watermark and other marks, and overwrites the same task", async () => {
      await saveUsageCursor(henchDir, "s1", { lastUuid: "w", consumed: 3 });
      await saveUsageMark(henchDir, "s1", takeUsageMark(assistantLine("a", u(1)), "T1", "t1"));
      await saveUsageMark(henchDir, "s1", takeUsageMark(assistantLine("a", u(1)), "T2", "t2"));
      await saveUsageMark(henchDir, "s1", takeUsageMark([assistantLine("a", u(1)), assistantLine("b", u(1))].join("\n"), "T1", "t1b"));

      const cursor = await loadUsageCursor(henchDir, "s1");
      expect(cursor.lastUuid).toBe("w");
      expect(cursor.consumed).toBe(3);
      expect(Object.keys(cursor.marks!).sort()).toEqual(["T1", "T2"]);
      expect(cursor.marks!.T1).toMatchObject({ at: "t1b", consumed: 2, lastUuid: "b" });
    });

    it("a cursor file written before marks existed loads without them", async () => {
      await mkdir(join(henchDir, "usage-cursors"), { recursive: true });
      await writeFile(join(henchDir, "usage-cursors", "old.json"), JSON.stringify({ lastUuid: "q", consumed: 9 }), "utf-8");
      expect(await loadUsageCursor(henchDir, "old")).toEqual({ lastUuid: "q", consumed: 9 });
    });

    it("drops malformed marks rather than failing the load", async () => {
      await mkdir(join(henchDir, "usage-cursors"), { recursive: true });
      await writeFile(join(henchDir, "usage-cursors", "bad.json"), JSON.stringify({
        consumed: 1, marks: { good: { task: "good", at: "x", consumed: 1, totals: { output: 5 } }, junk: "nope" },
      }), "utf-8");
      const cursor = await loadUsageCursor(henchDir, "bad");
      expect(Object.keys(cursor.marks!)).toEqual(["good"]);
      expect(cursor.marks!.good.totals).toEqual({ input: 0, output: 5, cacheCreationInput: 0, cacheReadInput: 0 });
    });
  });
});

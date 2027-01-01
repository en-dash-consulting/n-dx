import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const { mockResolveActor, mockResolveHost } = vi.hoisted(() => ({
  mockResolveActor: vi.fn(async () => "Test Actor <test@example.com>"),
  mockResolveHost: vi.fn(() => "test-host"),
}));

// cmdRecord resolves actor/host via git config and os.hostname(); stub both
// so the assertions below don't depend on the machine running the tests.
vi.mock("../../../src/process/actor-identity.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/process/actor-identity.js")>();
  return {
    ...actual,
    resolveActor: mockResolveActor,
    resolveHost: mockResolveHost,
  };
});

import { cmdRecord } from "../../../src/cli/commands/record.js";
import { listRuns } from "../../../src/store/runs.js";
import { DEFAULT_HENCH_CONFIG } from "../../../src/schema/index.js";
import { RM_RETRY } from "../../helpers/index.js";

/**
 * `hench record` writes an assisted run record so /ndx-work task execution is
 * visible in run history (issue #271). These tests exercise the command
 * directly against a temp .hench/ directory.
 */
describe("hench record", () => {
  let projectDir: string;
  let henchDir: string;

  beforeEach(async () => {
    projectDir = await mkdtemp(join(tmpdir(), "hench-record-"));
    henchDir = join(projectDir, ".hench");
    await mkdir(join(henchDir, "runs"), { recursive: true });
    const config = DEFAULT_HENCH_CONFIG();
    config.model = "claude-sonnet-4-6";
    await writeFile(
      join(henchDir, "config.json"),
      JSON.stringify(config),
      "utf-8",
    );
    // Silence command output during tests.
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(projectDir, { recursive: true, force: true, ...RM_RETRY });
  });

  it("writes an assisted run record, with zero usage when there is no session", async () => {
    await cmdRecord(projectDir, {
      task: "EPIC.F1.T2",
      title: "Implement login",
      status: "completed",
      summary: "Added auth flow",
    });

    const runs = await listRuns(henchDir);
    expect(runs).toHaveLength(1);
    const run = runs[0];
    expect(run.taskId).toBe("EPIC.F1.T2");
    expect(run.taskTitle).toBe("Implement login");
    expect(run.status).toBe("completed");
    expect(run.summary).toBe("Added auth flow");
    expect(run.assisted).toBe(true);
    expect(run.model).toBe("claude-sonnet-4-6");
    // Zeros because no Claude Code session is visible: tests/hermetic-harness.mjs
    // clears CLAUDE_CODE_SESSION_ID, which Claude Code otherwise exports to every
    // tool it runs — including the test runner. Without that, this case picked up
    // the ambient session's real transcript and asserted against live numbers.
    // All four fields are present so the shape does not vary with the source.
    expect(run.tokenUsage).toEqual({
      input: 0,
      output: 0,
      cacheCreationInput: 0,
      cacheReadInput: 0,
    });
    expect(run.tokens?.total ?? 0).toBe(0);
    expect(run.actor).toBe("Test Actor <test@example.com>");
    expect(run.host).toBe("test-host");
  });

  it("defaults status to completed and title to the task id", async () => {
    await cmdRecord(projectDir, { task: "T9" });

    const [run] = await listRuns(henchDir);
    expect(run.status).toBe("completed");
    expect(run.taskTitle).toBe("T9");
    expect(run.assisted).toBe(true);
  });

  it("accepts a non-completed status", async () => {
    await cmdRecord(projectDir, { task: "T9", status: "cancelled" });

    const [run] = await listRuns(henchDir);
    expect(run.status).toBe("cancelled");
  });

  it("throws when --task is missing", async () => {
    await expect(cmdRecord(projectDir, {})).rejects.toThrow(/task/i);
  });

  it("throws on an invalid --status", async () => {
    await expect(
      cmdRecord(projectDir, { task: "T1", status: "done" }),
    ).rejects.toThrow(/status/i);
  });

  it("throws on a negative --turns", async () => {
    await expect(
      cmdRecord(projectDir, { task: "T1", turns: "-3" }),
    ).rejects.toThrow(/turns/i);
  });

  /**
   * The start-of-task mark: `hench usage mark --task=<id>` snapshots the
   * transcript when the work begins, and the record measures from there. This
   * is what replaced the typed `--startedAt` window.
   */
  describe("token usage from a mark", () => {
    function message(uuid: string, output: number, cacheRead = 0, timestamp?: string): string {
      return JSON.stringify({
        type: "assistant",
        uuid,
        ...(timestamp ? { timestamp } : {}),
        message: {
          model: "claude-opus-5",
          usage: { input_tokens: 1, output_tokens: output, cache_creation_input_tokens: 2, cache_read_input_tokens: cacheRead },
        },
      });
    }

    async function writeTranscript(name: string, lines: string[]): Promise<string> {
      const path = join(projectDir, name);
      await writeFile(path, lines.join("\n"), "utf-8");
      return path;
    }

    async function markNow(task: string, transcript: string, session: string): Promise<void> {
      const { cmdUsage } = await import("../../../src/cli/commands/usage.js");
      await cmdUsage(projectDir, ["mark"], { task, transcript, session });
    }

    it("claims exactly what accumulated after the mark, per token class", async () => {
      // Two messages of unrelated work, then the mark, then two of this task.
      const before = await writeTranscript("t.jsonl", [message("a", 100, 9000), message("b", 50, 9000)]);
      await markNow("T1", before, "s-mark");
      const after = await writeTranscript("t.jsonl", [
        message("a", 100, 9000), message("b", 50, 9000),
        message("c", 7, 500), message("d", 3, 500),
      ]);

      await cmdRecord(projectDir, { task: "T1", transcript: after, session: "s-mark" });

      const [run] = await listRuns(henchDir);
      expect(run.tokenUsage).toEqual({ input: 2, output: 10, cacheCreationInput: 4, cacheReadInput: 1000 });
      expect(run.turns).toBe(2);
      // No warning: the mark is the boundary.
      expect(vi.mocked(console.error).mock.calls.flat().join("\n")).not.toMatch(/Warning/);
      const note = vi.mocked(console.log).mock.calls.flat().join("\n");
      expect(note).toMatch(/measured from the "T1" mark/);
      expect(note).toMatch(/fresh 16/);
      expect(note).toMatch(/cache-read 1,000/);
    });

    it("a deliberately wrong --startedAt yields the same tokens as none at all", async () => {
      const before = await writeTranscript("t.jsonl", [message("a", 100, 0, "2026-09-16T10:00:00Z")]);
      await markNow("T1", before, "s-wrong");
      const after = await writeTranscript("t.jsonl", [
        message("a", 100, 0, "2026-09-16T10:00:00Z"),
        message("b", 7, 0, "2026-09-16T10:05:00Z"),
      ]);

      await cmdRecord(projectDir, { task: "T1", transcript: after, session: "s-wrong", startedAt: "2026-09-16T10:04:00Z" });
      await markNow("T2", after, "s-wrong");
      const grown = await writeTranscript("t.jsonl", [
        message("a", 100, 0, "2026-09-16T10:00:00Z"),
        message("b", 7, 0, "2026-09-16T10:05:00Z"),
        message("c", 11, 0, "2026-09-16T10:09:00Z"),
      ]);
      // A time AFTER the only new message: the old window would have claimed nothing.
      await cmdRecord(projectDir, { task: "T2", transcript: grown, session: "s-wrong", startedAt: "2026-09-16T10:30:00Z" });

      const byTask = Object.fromEntries((await listRuns(henchDir)).map((r) => [r.taskId, r]));
      expect(byTask.T1.tokenUsage.output).toBe(7);
      expect(byTask.T2.tokenUsage.output).toBe(11);
      // …but the typed value is still the record's start time.
      expect(byTask.T2.startedAt).toBe("2026-09-16T10:30:00Z");
    });

    it("takes the run's startedAt from the mark when none is passed", async () => {
      const transcript = await writeTranscript("t.jsonl", [message("a", 1)]);
      await markNow("T1", transcript, "s-at");
      await cmdRecord(projectDir, { task: "T1", transcript, session: "s-at" });
      const [run] = await listRuns(henchDir);
      expect(Date.parse(run.startedAt)).not.toBeNaN();
      expect(Date.parse(run.finishedAt!)).toBeGreaterThanOrEqual(Date.parse(run.startedAt));
    });

    it("consumes the mark: a second record for the same task falls back and warns", async () => {
      const transcript = await writeTranscript("t.jsonl", [message("a", 100)]);
      await markNow("T1", transcript, "s-consume");
      await cmdRecord(projectDir, { task: "T1", transcript, session: "s-consume" });
      vi.mocked(console.error).mockClear();

      const grown = await writeTranscript("t.jsonl", [message("a", 100), message("b", 5)]);
      await cmdRecord(projectDir, { task: "T1", transcript: grown, session: "s-consume" });

      const runs = await listRuns(henchDir);
      expect(runs.map((r) => r.tokenUsage.output).sort()).toEqual([0, 5].sort());
      expect(vi.mocked(console.error).mock.calls.flat().join("\n")).toMatch(/no usage mark for "T1"/);
    });

    it("--mark consumes a mark taken under another name, leaving other marks alone", async () => {
      const transcript = await writeTranscript("t.jsonl", [message("a", 100)]);
      await markNow("skill:ndx-capture", transcript, "s-alias");
      await markNow("T-other", transcript, "s-alias");
      const grown = await writeTranscript("t.jsonl", [message("a", 100), message("b", 9)]);

      await cmdRecord(projectDir, { task: "item-42", mark: "skill:ndx-capture", transcript: grown, session: "s-alias" });

      const [run] = await listRuns(henchDir);
      expect(run.taskId).toBe("item-42");
      expect(run.tokenUsage.output).toBe(9);
      const { loadUsageCursor } = await import("../../../src/store/session-usage.js");
      const cursor = await loadUsageCursor(henchDir, "s-alias");
      expect(Object.keys(cursor.marks ?? {})).toEqual(["T-other"]);
      // The watermark moved to the end regardless of which mark was consumed.
      expect(cursor.consumed).toBe(2);
    });

    /**
     * The nesting case, as observed on 2026-10-06: `/ndx-work` marks a task and
     * records it at the end, and an `/ndx-adversarial-review` run inside that
     * window marks and records too. The review is recorded first, so the task's
     * window still contains it — and used to claim it again. Measured then: a
     * review of 10,898,780 tokens, and the task reporting 25,341,772 of which
     * those were a part, corrected by hand to 14,442,992.
     */
    it("a mark consumed inside another mark's window is claimed once, by the inner record", async () => {
      // a,b unrelated | mark A | c,d task work | mark R | e,f review | record R
      // | g wrap-up | record A.
      const v1 = await writeTranscript("t.jsonl", [message("a", 1), message("b", 1)]);
      await markNow("A", v1, "s-nest");

      const v2 = await writeTranscript("t.jsonl", [
        message("a", 1), message("b", 1), message("c", 10), message("d", 20),
      ]);
      await markNow("skill:review", v2, "s-nest");

      const v3 = await writeTranscript("t.jsonl", [
        message("a", 1), message("b", 1), message("c", 10), message("d", 20),
        message("e", 100), message("f", 200),
      ]);
      await cmdRecord(projectDir, { task: "R", mark: "skill:review", transcript: v3, session: "s-nest" });

      const v4 = await writeTranscript("t.jsonl", [
        message("a", 1), message("b", 1), message("c", 10), message("d", 20),
        message("e", 100), message("f", 200), message("g", 30),
      ]);
      await cmdRecord(projectDir, { task: "A", transcript: v4, session: "s-nest" });

      const byTask = Object.fromEntries((await listRuns(henchDir)).map((r) => [r.taskId, r]));
      // The review claims its own window, e+f.
      expect(byTask.R.tokenUsage.output).toBe(300);
      expect(byTask.R.turns).toBe(2);
      // The task claims c,d and g — its own work on both sides of the review —
      // and not e,f. Before this fix it claimed c..g, so e+f were counted twice.
      expect(byTask.A.tokenUsage.output).toBe(60);
      expect(byTask.A.turns).toBe(3);

      // The two together are exactly the outer window c..g: nothing double
      // -counted, and nothing lost either.
      const outerWindow = 10 + 20 + 100 + 200 + 30;
      expect(byTask.A.tokenUsage.output + byTask.R.tokenUsage.output).toBe(outerWindow);
      expect(byTask.A.turns + byTask.R.turns).toBe(5);
      // Every class, not just output: one input and two cache-creation per message.
      expect(byTask.A.tokenUsage.input + byTask.R.tokenUsage.input).toBe(5);
      expect(byTask.A.tokenUsage.cacheCreationInput + byTask.R.tokenUsage.cacheCreationInput).toBe(10);

      // The exclusion is stated, not silent.
      expect(vi.mocked(console.log).mock.calls.flat().join("\n")).toMatch(
        /was excluded: a record taken inside this window already claimed it/,
      );
    });

    it("an unnested mark claims its whole window — nothing is excluded", async () => {
      const before = await writeTranscript("t.jsonl", [message("a", 100, 9000)]);
      await markNow("T1", before, "s-solo");
      const after = await writeTranscript("t.jsonl", [
        message("a", 100, 9000), message("b", 7, 500), message("c", 3, 500),
      ]);

      await cmdRecord(projectDir, { task: "T1", transcript: after, session: "s-solo" });

      const [run] = await listRuns(henchDir);
      expect(run.tokenUsage).toEqual({ input: 2, output: 10, cacheCreationInput: 4, cacheReadInput: 1000 });
      expect(run.turns).toBe(2);
      expect(vi.mocked(console.log).mock.calls.flat().join("\n")).not.toMatch(/was excluded/);
    });

    it("charges a markless record to the marks that enclose it", async () => {
      // No mark for the inner work at all — it records off the watermark. The
      // task's mark must still not re-claim what that record took.
      const v1 = await writeTranscript("t.jsonl", [message("a", 5)]);
      await markNow("A", v1, "s-markless");
      const v2 = await writeTranscript("t.jsonl", [message("a", 5), message("b", 40)]);

      await cmdRecord(projectDir, { task: "other", transcript: v2, session: "s-markless" });
      const v3 = await writeTranscript("t.jsonl", [message("a", 5), message("b", 40), message("c", 9)]);
      await cmdRecord(projectDir, { task: "A", transcript: v3, session: "s-markless" });

      const byTask = Object.fromEntries((await listRuns(henchDir)).map((r) => [r.taskId, r]));
      // 45, not 40: with no mark and no watermark this record claims the whole
      // transcript — the documented fallback, and it warns. What matters here is
      // the next line.
      expect(byTask.other.tokenUsage.output).toBe(45);
      // A claims c alone. Both a and b were charged to its mark by the record
      // above, so neither is attributed twice.
      expect(byTask.A.tokenUsage.output).toBe(9);
    });

    it("reports an approximate delta when the marked message was compacted away", async () => {
      const before = await writeTranscript("t.jsonl", [message("a", 100), message("b", 50)]);
      await markNow("T1", before, "s-compact");
      // Compaction rewrote the transcript: the marked uuid is gone, totals differ.
      const rewritten = await writeTranscript("t.jsonl", [message("z", 160), message("c", 7)]);

      await cmdRecord(projectDir, { task: "T1", transcript: rewritten, session: "s-compact" });

      const [run] = await listRuns(henchDir);
      // now (167) − then (150) = 17, computed from the two snapshots.
      expect(run.tokenUsage.output).toBe(17);
      expect(vi.mocked(console.log).mock.calls.flat().join("\n")).toMatch(/approximate/);
    });
  });

  /**
   * Usage comes from the session transcript, so assisted runs stop reporting
   * zeros. Driven through `--transcript` rather than the ambient session: a
   * fixture is deterministic, and the live transcript grows between assertions.
   */
  describe("token usage from a transcript", () => {
    /** One assistant message, in the shape Claude Code writes. */
    function message(uuid: string, output: number, cacheRead = 0): string {
      return JSON.stringify({
        type: "assistant",
        uuid,
        message: {
          model: "claude-opus-5",
          usage: {
            input_tokens: 1,
            output_tokens: output,
            cache_creation_input_tokens: 2,
            cache_read_input_tokens: cacheRead,
          },
        },
      });
    }

    async function writeTranscript(name: string, lines: string[]): Promise<string> {
      const path = join(projectDir, name);
      await writeFile(path, lines.join("\n"), "utf-8");
      return path;
    }

    it("records the transcript's usage and takes its model", async () => {
      const transcript = await writeTranscript("t.jsonl", [
        message("a", 100, 5000),
        message("b", 50),
      ]);

      await cmdRecord(projectDir, { task: "T1", transcript, session: "s1" });

      const [run] = await listRuns(henchDir);
      expect(run.tokenUsage).toEqual({
        input: 2,
        output: 150,
        cacheCreationInput: 4,
        cacheReadInput: 5000,
      });
      // The model actually used, not the configured default.
      expect(run.model).toBe("claude-opus-5");
      // One usage-bearing message is one API call, which is what a turn counts.
      expect(run.turns).toBe(2);
      // saveRun derives the rollup tuple, which is what joins to the PRD item.
      expect(run.tokens?.total).toBe(2 + 150 + 4 + 5000);
    });

    it("stores the 1-hour share of the cache writes without changing any count", async () => {
      const split = (uuid: string, oneHour: number) => {
        const line = JSON.parse(message(uuid, 10));
        line.message.usage.cache_creation = { ephemeral_5m_input_tokens: 2 - oneHour, ephemeral_1h_input_tokens: oneHour };
        return JSON.stringify(line);
      };
      const plain = await writeTranscript("plain.jsonl", [message("a", 10), message("b", 10)]);
      const withSplit = await writeTranscript("split.jsonl", [split("a", 2), split("b", 0)]);

      await cmdRecord(projectDir, { task: "PLAIN", transcript: plain, session: "s-plain" });
      await cmdRecord(projectDir, { task: "SPLIT", transcript: withSplit, session: "s-split" });

      const runs = await listRuns(henchDir);
      const [plainRun, splitRun] = ["PLAIN", "SPLIT"].map((id) => runs.find((r) => r.taskId === id)!);
      expect(splitRun.tokenUsage).toEqual({ ...plainRun.tokenUsage, cacheCreation1hInput: 2 });
      expect(splitRun.tokens).toEqual(plainRun.tokens);
      const notes = vi.mocked(console.log).mock.calls.flat().filter((line) => /tokens \(fresh/.test(String(line)));
      expect(notes).toHaveLength(2);
      expect(notes[1]).toBe(notes[0]);
    });

    it("claims only what is new when one session records twice", async () => {
      // The case this exists for: a single Claude Code session completing several
      // tasks. Without a watermark both records would claim the whole session.
      const first = await writeTranscript("t1.jsonl", [message("a", 100)]);
      await cmdRecord(projectDir, { task: "T1", transcript: first, session: "s1" });

      const second = await writeTranscript("t2.jsonl", [message("a", 100), message("b", 7)]);
      await cmdRecord(projectDir, { task: "T2", transcript: second, session: "s1" });

      const runs = await listRuns(henchDir);
      const byTask = Object.fromEntries(runs.map((r) => [r.taskId, r]));
      expect(byTask.T1.tokenUsage.output).toBe(100);
      expect(byTask.T2.tokenUsage.output).toBe(7);
    });

    it("keeps separate watermarks per session", async () => {
      const transcript = await writeTranscript("t.jsonl", [message("a", 100)]);

      await cmdRecord(projectDir, { task: "T1", transcript, session: "s1" });
      await cmdRecord(projectDir, { task: "T2", transcript, session: "s2" });

      // A different session has consumed nothing, so it sees the full file.
      const runs = await listRuns(henchDir);
      for (const run of runs) expect(run.tokenUsage.output).toBe(100);
    });

    it("records zero when nothing is new, rather than repeating the last delta", async () => {
      const transcript = await writeTranscript("t.jsonl", [message("a", 100)]);
      await cmdRecord(projectDir, { task: "T1", transcript, session: "s1" });
      await cmdRecord(projectDir, { task: "T2", transcript, session: "s1" });

      const [second] = (await listRuns(henchDir)).filter((r) => r.taskId === "T2");
      expect(second.tokenUsage.output).toBe(0);
      expect(second.turns).toBe(0);
    });

    it("prefers explicit token flags over the transcript", async () => {
      const transcript = await writeTranscript("t.jsonl", [message("a", 100)]);

      await cmdRecord(projectDir, {
        task: "T1",
        transcript,
        session: "s1",
        "output-tokens": "42",
        "input-tokens": "7",
      });

      const [run] = await listRuns(henchDir);
      expect(run.tokenUsage.output).toBe(42);
      expect(run.tokenUsage.input).toBe(7);
    });

    it("advances the watermark even when flags supplied the numbers", async () => {
      // Otherwise the next transcript-derived record would claim this spend too.
      const transcript = await writeTranscript("t.jsonl", [message("a", 100)]);
      await cmdRecord(projectDir, { task: "T1", transcript, session: "s1", "output-tokens": "42" });

      await cmdRecord(projectDir, { task: "T2", transcript, session: "s1" });

      const [second] = (await listRuns(henchDir)).filter((r) => r.taskId === "T2");
      expect(second.tokenUsage.output).toBe(0);
    });

    it("records without usage when --no-tokens is passed", async () => {
      const transcript = await writeTranscript("t.jsonl", [message("a", 100)]);

      await cmdRecord(projectDir, { task: "T1", transcript, session: "s1", "no-tokens": "true" });

      const [run] = await listRuns(henchDir);
      expect(run.tokenUsage.output).toBe(0);
      expect(run.model).toBe("claude-sonnet-4-6");
    });

    it("burns spend suppressed by --no-tokens instead of deferring it to the next record", async () => {
      // --no-tokens means "this run claims nothing" — not "hold my spend for
      // whoever records next". The watermark must advance past the suppressed
      // messages, exactly as it already does when explicit flags supply the
      // numbers ("that spend is now accounted for").
      const transcript = await writeTranscript("t.jsonl", [message("a", 100)]);
      await cmdRecord(projectDir, { task: "A", transcript, session: "s1", "no-tokens": "true" });

      const grown = await writeTranscript("t2.jsonl", [message("a", 100), message("b", 7)]);
      await cmdRecord(projectDir, { task: "B", transcript: grown, session: "s1" });

      const runs = await listRuns(henchDir);
      const byTask = Object.fromEntries(runs.map((r) => [r.taskId, r]));
      expect(byTask.A.tokenUsage.output).toBe(0);
      // B claims only its own message — A's suppressed 100 must not roll in.
      expect(byTask.B.tokenUsage.output).toBe(7);
    });

    it("fails loudly for a named transcript it cannot read", async () => {
      // Silence about a file the caller asked for by name would look like a run
      // that genuinely cost nothing.
      await expect(
        cmdRecord(projectDir, { task: "T1", transcript: join(projectDir, "missing.jsonl") }),
      ).rejects.toThrow(/transcript/i);
    });

    it("still records when the session has no transcript to find", async () => {
      // A missing transcript must cost the tokens, never the record.
      await cmdRecord(projectDir, { task: "T1", session: "no-such-session" });

      const [run] = await listRuns(henchDir);
      expect(run.taskId).toBe("T1");
      expect(run.tokenUsage.output).toBe(0);
    });
  });

  /**
   * The usage window is what stops one record from claiming a whole session.
   * A malformed window must be an error (like --turns already is), and a
   * genuinely windowless first record must say what it is about to claim —
   * silence here once attributed 549 messages and 127M cache-read tokens,
   * four earlier tasks' spend included, to a single PRD item.
   */
  describe("usage window validation", () => {
    function message(uuid: string, output: number): string {
      return JSON.stringify({
        type: "assistant",
        uuid,
        message: {
          model: "claude-opus-5",
          usage: { input_tokens: 1, output_tokens: output },
        },
      });
    }

    it("rejects an unparseable --startedAt instead of silently claiming everything", async () => {
      // A locale-formatted date — exactly what a non-US `Get-Date` produces.
      await expect(
        cmdRecord(projectDir, { task: "T1", startedAt: "25/08/2026" }),
      ).rejects.toThrow(/--startedAt/);
    });

    it("rejects an unparseable --since the same way", async () => {
      await expect(
        cmdRecord(projectDir, { task: "T1", since: "not-a-time" }),
      ).rejects.toThrow(/--since/);
    });

    it("warns, naming the mark command, before an unmarked first record claims a whole transcript", async () => {
      const transcript = join(projectDir, "windowless.jsonl");
      await writeFile(transcript, [message("a", 100), message("b", 50), message("c", 7)].join("\n"), "utf-8");

      await cmdRecord(projectDir, { task: "T1", transcript, session: "s-warn" });

      // The record is still written — the warning informs, it does not block.
      const [run] = await listRuns(henchDir);
      expect(run.tokenUsage.output).toBe(157);

      const warned = vi.mocked(console.error).mock.calls.flat().join("\n");
      expect(warned).toMatch(/3 usage-bearing messages/);
      expect(warned).toMatch(/hench usage mark --task=T1/);
    });

    it("a typed --startedAt no longer narrows the claim — it is metadata", async () => {
      const transcript = join(projectDir, "typed.jsonl");
      await writeFile(transcript, [message("a", 100), message("b", 50)].join("\n"), "utf-8");

      // A wildly wrong start time: under the old window semantics this would
      // have excluded every message (they carry no timestamp → kept, so use a
      // future time to make the point) — now the number is the same regardless.
      await cmdRecord(projectDir, { task: "T1", transcript, session: "s-typed", startedAt: "2099-01-01T00:00:00Z" });
      const [run] = await listRuns(henchDir);
      expect(run.tokenUsage.output).toBe(150);
      expect(run.startedAt).toBe("2099-01-01T00:00:00Z");
    });

    it("does not warn when an explicit --since window was given", async () => {
      const transcript = join(projectDir, "windowed.jsonl");
      await writeFile(transcript, [message("a", 100), message("b", 50)].join("\n"), "utf-8");

      await cmdRecord(projectDir, {
        task: "T1",
        transcript,
        session: "s-windowed",
        since: "2026-08-25T00:00:00Z",
      });

      const warned = vi.mocked(console.error).mock.calls.flat().join("\n");
      expect(warned).not.toMatch(/usage-bearing messages/);
    });
  });
});

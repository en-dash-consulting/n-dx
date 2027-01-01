/**
 * Tests for IncrementalTaskUsageAggregator.
 *
 * Covers:
 * - Initial full aggregation of all run files
 * - Incremental updates for added/modified/deleted files
 * - Accuracy of totals after incremental updates
 * - Edge cases: missing directory, empty runs, malformed files
 * - Stale entry pruning for deleted PRD tasks
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, writeFile, mkdir, rm, unlink, utimes, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { IncrementalTaskUsageAggregator } from "../../../src/server/task-usage/incremental-task-usage.js";

describe("IncrementalTaskUsageAggregator", () => {
  let tmpDir: string;
  let runsDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "incr-task-usage-"));
    runsDir = join(tmpDir, ".hench", "runs");
    await mkdir(runsDir, { recursive: true });
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  /** Write a run file with the given task ID and token usage. */
  async function writeRun(
    filename: string,
    taskId: string,
    tokens: { input?: number; output?: number; cacheCreationInput?: number; cacheReadInput?: number } = {},
    model?: string,
  ): Promise<void> {
    await writeFile(
      join(runsDir, filename),
      JSON.stringify({
        id: filename.replace(/\.json$/, ""),
        taskId,
        startedAt: new Date().toISOString(),
        status: "completed",
        ...(model ? { model } : {}),
        tokenUsage: {
          input: tokens.input ?? 0,
          output: tokens.output ?? 0,
          ...(tokens.cacheCreationInput !== undefined ? { cacheCreationInput: tokens.cacheCreationInput } : {}),
          ...(tokens.cacheReadInput !== undefined ? { cacheReadInput: tokens.cacheReadInput } : {}),
        },
      }),
      "utf-8",
    );
  }

  // ---------------------------------------------------------------------------
  // Initial full aggregation
  // ---------------------------------------------------------------------------

  describe("initial aggregation", () => {
    it("processes all existing run files on first call", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });
      await writeRun("run-2.json", "task-b", { input: 200, output: 100 });
      await writeRun("run-3.json", "task-a", { input: 50, output: 25 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      const usage = await aggregator.getTaskUsage();

      expect(usage["task-a"]).toMatchObject({ totalTokens: 225, runCount: 2 });
      expect(usage["task-b"]).toMatchObject({ totalTokens: 300, runCount: 1 });
    });

    it("returns empty object when no run files exist", async () => {
      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      const usage = await aggregator.getTaskUsage();
      expect(usage).toEqual({});
    });

    it("handles missing runs directory gracefully", async () => {
      const missingDir = join(tmpDir, "missing", "runs");
      const aggregator = new IncrementalTaskUsageAggregator(missingDir);
      const usage = await aggregator.getTaskUsage();
      expect(usage).toEqual({});
    });

    it("includes cache tokens in total", async () => {
      await writeRun("run-1.json", "task-a", {
        input: 100,
        output: 50,
        cacheCreationInput: 30,
        cacheReadInput: 20,
      });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      const usage = await aggregator.getTaskUsage();

      expect(usage["task-a"]).toMatchObject({ totalTokens: 200, runCount: 1 });
    });

    it("keeps the four billed classes apart, not just their sum", async () => {
      // The aggregator used to collapse every run to one `totalTokens` and
      // report zeros for the breakdown, which left the dashboard unable to
      // separate cache reads — the dominant term — from newly processed
      // tokens, and unable to price anything at all.
      await writeRun("run-1.json", "task-a", {
        input: 100,
        output: 50,
        cacheCreationInput: 30,
        cacheReadInput: 20,
      });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      const usage = await aggregator.getTaskUsage();

      expect(usage["task-a"]).toMatchObject({
        totalTokens: 200,
        inputTokens: 100,
        outputTokens: 50,
        cacheCreationTokens: 30,
        cacheReadTokens: 20,
        runCount: 1,
      });
    });

    it("carries the breakdown through to file contributions", async () => {
      await writeRun("run-1.json", "task-a", {
        input: 100,
        output: 50,
        cacheCreationInput: 30,
        cacheReadInput: 20,
      });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      await aggregator.getTaskUsage();

      expect(aggregator.getFileContributions()).toEqual([
        {
          itemId: "task-a",
          tokens: {
            input: 100,
            output: 50,
            cacheCreation: 30,
            cacheRead: 20,
            total: 200,
            costUsd: expect.any(Number),
          },
        },
      ]);
    });

    it("prices each run at the model that run recorded", async () => {
      // Opus output bills far above Haiku output. Pricing both at one blended
      // rate is the error this per-file pricing exists to avoid, so the two
      // runs must not come out equal despite identical token counts.
      await writeRun("cheap.json", "task-a", { input: 0, output: 1_000_000 }, "claude-haiku-4-5");
      await writeRun("dear.json", "task-b", { input: 0, output: 1_000_000 }, "claude-opus-5");

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      const usage = await aggregator.getTaskUsage();

      expect(usage["task-a"].costUsd).toBeGreaterThan(0);
      expect(usage["task-b"].costUsd).toBeGreaterThan(usage["task-a"].costUsd);
      expect(usage["task-a"].costFullyAttributed).toBe(true);
      expect(usage["task-b"].costFullyAttributed).toBe(true);
    });

    it("flags a run whose model is not in the price table", async () => {
      await writeRun("run-1.json", "task-a", { input: 10, output: 10 }, "some-model-we-never-shipped");

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      const usage = await aggregator.getTaskUsage();

      // Priced at the fallback rather than at zero — a zero would read as
      // "this was free" — but marked so the UI can say it is an estimate.
      expect(usage["task-a"].costUsd).toBeGreaterThan(0);
      expect(usage["task-a"].costFullyAttributed).toBe(false);
    });

    it("flags a run whose reviewer's model is not in the price table", async () => {
      const tokenUsage = { input: 10, output: 10 };
      await writeFile(join(runsDir, "run-1.json"), JSON.stringify({
        id: "run-1", taskId: "task-a", status: "completed", model: "claude-opus-5", tokenUsage,
        turnTokenUsage: [{ turn: 1, model: "some-model-we-never-shipped", ...tokenUsage }],
      }), "utf-8");

      const usage = await new IncrementalTaskUsageAggregator(runsDir).getTaskUsage();

      expect(usage["task-a"].costFullyAttributed).toBe(false);
    });

    it("prices cache reads far below fresh input", async () => {
      // The whole reason the token total is a bad headline: the same count of
      // cache reads costs roughly a tenth of what fresh input costs.
      await writeRun("fresh.json", "task-a", { input: 1_000_000 }, "claude-sonnet-5");
      await writeRun("cached.json", "task-b", { cacheReadInput: 1_000_000 }, "claude-sonnet-5");

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      const usage = await aggregator.getTaskUsage();

      expect(usage["task-a"].totalTokens).toBe(usage["task-b"].totalTokens);
      expect(usage["task-b"].costUsd).toBeLessThan(usage["task-a"].costUsd / 2);
    });

    it("skips files without a taskId", async () => {
      await writeFile(
        join(runsDir, "orphan.json"),
        JSON.stringify({ id: "orphan", status: "completed", tokenUsage: { input: 100, output: 50 } }),
        "utf-8",
      );

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      const usage = await aggregator.getTaskUsage();
      expect(usage).toEqual({});
    });

    it("skips malformed JSON files", async () => {
      await writeRun("good.json", "task-a", { input: 100, output: 50 });
      await writeFile(join(runsDir, "bad.json"), "not json {{{", "utf-8");

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      const usage = await aggregator.getTaskUsage();

      expect(usage["task-a"]).toMatchObject({ totalTokens: 150, runCount: 1 });
      expect(Object.keys(usage)).toHaveLength(1);
    });

    it("ignores hidden files (dot-prefixed)", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });
      await writeFile(
        join(runsDir, ".aggregation-checkpoint.json"),
        JSON.stringify({ timestamp: "now", files: {} }),
        "utf-8",
      );

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      const usage = await aggregator.getTaskUsage();

      expect(Object.keys(usage)).toHaveLength(1);
      expect(usage["task-a"]).toMatchObject({ totalTokens: 150, runCount: 1 });
    });
  });

  // ---------------------------------------------------------------------------
  // Incremental updates — added files
  // ---------------------------------------------------------------------------

  describe("incremental: added files", () => {
    it("picks up newly added run files without re-processing existing ones", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);

      // Initial aggregation
      const first = await aggregator.getTaskUsage();
      expect(first["task-a"]).toMatchObject({ totalTokens: 150, runCount: 1 });

      // Add a new file
      await writeRun("run-2.json", "task-a", { input: 200, output: 100 });

      // Incremental update
      const second = await aggregator.getTaskUsage();
      expect(second["task-a"]).toMatchObject({ totalTokens: 450, runCount: 2 });
    });

    it("handles new files for new tasks", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      await aggregator.getTaskUsage();

      // Add file for a different task
      await writeRun("run-2.json", "task-b", { input: 300, output: 200 });

      const usage = await aggregator.getTaskUsage();
      expect(usage["task-a"]).toMatchObject({ totalTokens: 150, runCount: 1 });
      expect(usage["task-b"]).toMatchObject({ totalTokens: 500, runCount: 1 });
    });
  });

  // ---------------------------------------------------------------------------
  // Incremental updates — modified files
  // ---------------------------------------------------------------------------

  describe("incremental: modified files", () => {
    it("re-reads modified files and updates totals correctly", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      const first = await aggregator.getTaskUsage();
      expect(first["task-a"]).toMatchObject({ totalTokens: 150, runCount: 1 });

      // Modify the file with different token counts (changes size → detected)
      await writeRun("run-1.json", "task-a", { input: 500, output: 250 });

      const second = await aggregator.getTaskUsage();
      expect(second["task-a"]).toMatchObject({ totalTokens: 750, runCount: 1 });
    });

    it("handles task ID change in a modified file", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      await aggregator.getTaskUsage();

      // Re-write the same file but with a different taskId
      await writeRun("run-1.json", "task-b", { input: 100, output: 50 });

      const usage = await aggregator.getTaskUsage();
      expect(usage["task-a"]).toBeUndefined();
      expect(usage["task-b"]).toMatchObject({ totalTokens: 150, runCount: 1 });
    });

    it("detects a same-size rewrite whose mtime did not advance", async () => {
      // The hazard the test above hits by accident on Windows, made
      // deterministic. Windows advances file timestamps in ticks — measured gaps
      // between consecutive distinct mtimes ran up to 10ms, and 163 of 200
      // back-to-back same-size rewrites produced an identical mtimeMs. Under
      // mtime+size detection that rewrite is invisible.
      //
      // utimes pins the mtime back to its earlier value, reproducing the
      // collision exactly and on every platform, so this asserts the contract
      // rather than the host's timer resolution. Both payloads are the same
      // length by construction (taskId and the ISO timestamp are fixed width),
      // which is the point — a size change would mask the problem.
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });
      const runFile = join(runsDir, "run-1.json");

      // Pin BEFORE the first read as well as after the rewrite. A fresh write
      // leaves a fractional mtimeMs (…915.4949) while utimes stores whole
      // milliseconds (…915), so pinning only the second write still leaves the
      // two snapshots different and the change gets detected for the wrong
      // reason — this test passed against the unfixed code until both were
      // pinned.
      //
      // The instant is fixed rather than read back off the file so it also lands
      // inside the granularity window deterministically. Detecting this rewrite
      // rests entirely on the content hash — mtime and size are equal by
      // construction — and a hash is only carried when the FIRST scan runs within
      // MTIME_GRANULARITY_MS (16ms) of the write, a bound a loaded CI runner
      // misses. When it did, the rewrite went unnoticed and the failure read as a
      // detector that no longer sees same-size rewrites.
      const pinned = new Date(Date.now() + 60_000);
      await utimes(runFile, pinned, pinned);

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      expect((await aggregator.getTaskUsage())["task-a"]).toMatchObject({ totalTokens: 150, runCount: 1 });

      const before = await stat(runFile);
      await writeRun("run-1.json", "task-b", { input: 100, output: 50 });
      await utimes(runFile, pinned, pinned);
      const after = await stat(runFile);

      // The precondition IS the hazard: byte-identical length, identical mtime.
      expect(after.size).toBe(before.size);
      expect(after.mtimeMs).toBe(before.mtimeMs);

      const usage = await aggregator.getTaskUsage();
      expect(usage["task-a"]).toBeUndefined();
      expect(usage["task-b"]).toMatchObject({ totalTokens: 150, runCount: 1 });
    });
  });

  // ---------------------------------------------------------------------------
  // Incremental updates — deleted files
  // ---------------------------------------------------------------------------

  describe("incremental: deleted files", () => {
    it("subtracts contributions from deleted files", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });
      await writeRun("run-2.json", "task-a", { input: 200, output: 100 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      const first = await aggregator.getTaskUsage();
      expect(first["task-a"]).toMatchObject({ totalTokens: 450, runCount: 2 });

      // Delete one run
      await unlink(join(runsDir, "run-1.json"));

      const second = await aggregator.getTaskUsage();
      expect(second["task-a"]).toMatchObject({ totalTokens: 300, runCount: 1 });
    });

    it("removes task entry when all runs are deleted", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      await aggregator.getTaskUsage();

      await unlink(join(runsDir, "run-1.json"));

      const usage = await aggregator.getTaskUsage();
      expect(usage["task-a"]).toBeUndefined();
      expect(Object.keys(usage)).toHaveLength(0);
    });
  });

  // ---------------------------------------------------------------------------
  // Mixed operations
  // ---------------------------------------------------------------------------

  describe("mixed add/modify/delete", () => {
    it("handles concurrent add, modify, and delete correctly", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });
      await writeRun("run-2.json", "task-b", { input: 200, output: 100 });
      await writeRun("run-3.json", "task-a", { input: 50, output: 25 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      await aggregator.getTaskUsage();

      // Delete run-1 (task-a, 150 tokens)
      await unlink(join(runsDir, "run-1.json"));
      // Modify run-2 (task-b, 300→500 tokens)
      await writeRun("run-2.json", "task-b", { input: 300, output: 200 });
      // Add run-4 (task-c, new task)
      await writeRun("run-4.json", "task-c", { input: 400, output: 200 });

      const usage = await aggregator.getTaskUsage();

      // task-a: only run-3 remains (75 tokens)
      expect(usage["task-a"]).toMatchObject({ totalTokens: 75, runCount: 1 });
      // task-b: run-2 updated (500 tokens)
      expect(usage["task-b"]).toMatchObject({ totalTokens: 500, runCount: 1 });
      // task-c: run-4 added (600 tokens)
      expect(usage["task-c"]).toMatchObject({ totalTokens: 600, runCount: 1 });
    });
  });

  // ---------------------------------------------------------------------------
  // No-change short-circuit
  // ---------------------------------------------------------------------------

  describe("no-change short-circuit", () => {
    it("returns cached results when no files have changed", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);

      const first = await aggregator.getTaskUsage();
      const second = await aggregator.getTaskUsage();

      // Results should be identical (served from cache)
      expect(second).toEqual(first);
    });

    /**
     * A quiet poll must still re-evaluate freshness.
     *
     * The hash exists only for the window where mtime cannot be trusted, and the
     * module's contract is that a file is "hashed for the scan or two following
     * its last write and never again". Delivering that requires re-snapshotting
     * surviving files on EVERY scan — including scans where nothing changed,
     * which is the common case. While the re-snapshot ran only after the
     * short-circuit, a file first seen inside the granularity window kept its
     * carried hash forever and was re-read on every poll for the life of the
     * process.
     *
     * These reach into private state deliberately. The defect is invisible in
     * the public result — `getTaskUsage()` returns the same correct numbers
     * either way — and lives entirely in what the cache retains and re-reads.
     */
    function snapshotOf(aggregator: IncrementalTaskUsageAggregator, file: string) {
      const internals = aggregator as unknown as {
        fileSnapshots: Map<string, { contentHash: string | null; mtimeMayBeShared: boolean }>;
      };
      return internals.fileSnapshots.get(file);
    }

    /** Long enough that the file's mtime is older than MTIME_GRANULARITY_MS (16ms). */
    const PAST_GRANULARITY_WINDOW_MS = 80;

    it("drops the carried hash on a quiet poll once the mtime ages out", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });
      const runFile = join(runsDir, "run-1.json");

      // Whole milliseconds, matching the pinning in the same-size-rewrite test
      // above: a fresh write leaves a fractional mtimeMs that utimes would round,
      // and this test needs the mtime to be IDENTICAL across polls so they stay
      // quiet. A changed mtime would be categorised as modified, which
      // re-snapshots anyway and would hide the defect.
      const pinned = new Date(Math.floor((await stat(runFile)).mtimeMs));
      await utimes(runFile, pinned, pinned);
      // Read back what the filesystem actually stored rather than assuming utimes
      // round-trips exactly, then drive the clock from that.
      const pinnedMs = (await stat(runFile)).mtimeMs;

      // Move the clock rather than waiting on it. Both phases are needed here —
      // in-window is mtime >= now - 16ms, aged is mtime < now - 16ms — and the
      // poll in between has to stay quiet, so the mtime is the one thing that
      // cannot move. Sleeping made the in-window phase depend on the first scan
      // landing within 16ms of the write, which a loaded CI runner misses.
      vi.useFakeTimers();
      try {
        vi.setSystemTime(pinnedMs);

        const aggregator = new IncrementalTaskUsageAggregator(runsDir);
        await aggregator.getTaskUsage();

        // Precondition, not decoration: with nothing carried the rest of this case
        // would pass vacuously.
        expect(snapshotOf(aggregator, "run-1.json")?.contentHash).not.toBe(null);

        vi.setSystemTime(pinnedMs + PAST_GRANULARITY_WINDOW_MS);

        // A quiet poll: same mtime, same size, same bytes.
        await aggregator.getTaskUsage();

        expect(snapshotOf(aggregator, "run-1.json")?.mtimeMayBeShared).toBe(false);
        expect(snapshotOf(aggregator, "run-1.json")?.contentHash).toBe(null);
      } finally {
        vi.useRealTimers();
      }
    });

    it("stops re-reading a file whose mtime is old, however many quiet polls follow", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });
      const runFile = join(runsDir, "run-1.json");
      const pinned = new Date(Math.floor((await stat(runFile)).mtimeMs));
      await utimes(runFile, pinned, pinned);
      const pinnedMs = (await stat(runFile)).mtimeMs;

      // Clock-driven for the same reason as the case above: the in-window phase
      // must not depend on this scan landing within 16ms of the write.
      vi.useFakeTimers();
      try {
        vi.setSystemTime(pinnedMs);

        const aggregator = new IncrementalTaskUsageAggregator(runsDir);
        const hashSpy = vi.spyOn(
          aggregator as unknown as { hashFile: (file: string) => Promise<string | null> },
          "hashFile",
        );

        await aggregator.getTaskUsage();
        expect(hashSpy).toHaveBeenCalled(); // in-window: hashed, as designed

        vi.setSystemTime(pinnedMs + PAST_GRANULARITY_WINDOW_MS);
        await aggregator.getTaskUsage(); // the one further scan the contract allows

        // From here the file is stat-only forever. Every one of these polls used to
        // re-hash it — the steady-state cost the whole snapshot design exists to
        // avoid, paid on every poll for the life of the process.
        hashSpy.mockClear();
        await aggregator.getTaskUsage();
        await aggregator.getTaskUsage();
        await aggregator.getTaskUsage();

        expect(hashSpy).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps a file's tokens when its bytes cannot be read", async () => {
      // `hashFile` returns null when the read fails, and its docblock says the
      // caller treats that as "no usable hash" rather than as a change. The
      // caller did the opposite: the comparison guarded the PREVIOUS hash against
      // null but not the new one, so `"abc" !== null` reported the file modified.
      //
      // Here that is worse than a spurious change flag. Being modified means
      // subtract-then-re-read, and if the re-read fails too the contribution is
      // simply gone — the file's tokens vanish from the aggregate until something
      // else touches it. Absence of evidence became a silent deletion.
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });
      const runFile = join(runsDir, "run-1.json");
      // Pinned forward, not read back off the file: this case only needs the
      // in-window phase (never the aged one), so a fixed future instant keeps the
      // mtime inside the granularity window however long the scan takes to start.
      // Reading it back would tie the precondition below to a 16ms deadline.
      const pinned = new Date(Date.now() + 60_000);
      await utimes(runFile, pinned, pinned);

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      expect((await aggregator.getTaskUsage())["task-a"]).toMatchObject({ totalTokens: 150, runCount: 1 });

      // Precondition: a hash really is being carried, so this exercises the
      // branch it is meant to rather than passing vacuously.
      expect(snapshotOf(aggregator, "run-1.json")?.contentHash).not.toBe(null);

      // Read fails while stat still succeeds: a locked file, a permissions change,
      // an I/O error. Injected because reproducing it from the filesystem is
      // platform-specific while the branch under test is not.
      const internals = aggregator as unknown as {
        hashFile: (file: string) => Promise<string | null>;
        readFileContribution: (file: string) => Promise<unknown>;
      };
      internals.hashFile = async () => null;
      const readSpy = vi.spyOn(internals, "readFileContribution");

      const usage = await aggregator.getTaskUsage();

      // The tokens are still there, and no re-read was attempted at all.
      expect(usage["task-a"]).toMatchObject({ totalTokens: 150, runCount: 1 });
      expect(readSpy).not.toHaveBeenCalled();
    });

    it("still skips the subtract/re-read work when nothing changed", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      const first = await aggregator.getTaskUsage();

      const readSpy = vi.spyOn(
        aggregator as unknown as { readFileContribution: (file: string) => Promise<unknown> },
        "readFileContribution",
      );

      const second = await aggregator.getTaskUsage();

      // Re-snapshotting earlier must not turn a quiet poll into a re-read: the
      // short-circuit still has to stand between the scan and the contribution
      // work. Moving the loop up is a fix for what the cache RETAINS, not a
      // licence to redo the aggregation.
      expect(readSpy).not.toHaveBeenCalled();
      expect(second).toEqual(first);
    });
  });

  // ---------------------------------------------------------------------------
  // Reset
  // ---------------------------------------------------------------------------

  describe("reset", () => {
    it("forces a full rebuild after reset", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      const first = await aggregator.getTaskUsage();
      expect(first["task-a"]).toMatchObject({ totalTokens: 150, runCount: 1 });

      // Delete run-1 and add run-2, then reset so the aggregator
      // processes all files fresh
      await unlink(join(runsDir, "run-1.json"));
      await writeRun("run-2.json", "task-b", { input: 300, output: 200 });

      aggregator.reset();

      const usage = await aggregator.getTaskUsage();
      expect(usage["task-a"]).toBeUndefined();
      expect(usage["task-b"]).toMatchObject({ totalTokens: 500, runCount: 1 });
    });
  });

  // ---------------------------------------------------------------------------
  // Stale entry pruning
  // ---------------------------------------------------------------------------

  describe("pruneStaleEntries", () => {
    it("removes entries for task IDs not in the valid set", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });
      await writeRun("run-2.json", "task-b", { input: 200, output: 100 });
      await writeRun("run-3.json", "task-c", { input: 50, output: 25 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      await aggregator.getTaskUsage();

      // Only task-a is valid; task-b and task-c were "deleted" from PRD
      const pruned = aggregator.pruneStaleEntries(new Set(["task-a"]));
      expect(pruned).toBe(2);

      const usage = await aggregator.getTaskUsage();
      expect(usage["task-a"]).toMatchObject({ totalTokens: 150, runCount: 1 });
      expect(usage["task-b"]).toBeUndefined();
      expect(usage["task-c"]).toBeUndefined();
      expect(Object.keys(usage)).toHaveLength(1);
    });

    it("returns 0 when all entries are valid", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });
      await writeRun("run-2.json", "task-b", { input: 200, output: 100 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      await aggregator.getTaskUsage();

      const pruned = aggregator.pruneStaleEntries(new Set(["task-a", "task-b"]));
      expect(pruned).toBe(0);

      const usage = await aggregator.getTaskUsage();
      expect(Object.keys(usage)).toHaveLength(2);
    });

    it("handles empty valid set (prunes everything)", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });
      await writeRun("run-2.json", "task-b", { input: 200, output: 100 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      await aggregator.getTaskUsage();

      const pruned = aggregator.pruneStaleEntries(new Set());
      expect(pruned).toBe(2);

      const usage = await aggregator.getTaskUsage();
      expect(Object.keys(usage)).toHaveLength(0);
    });

    it("pruned entries do not reappear on next refresh (files unchanged)", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });
      await writeRun("run-2.json", "deleted-task", { input: 200, output: 100 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      await aggregator.getTaskUsage();

      aggregator.pruneStaleEntries(new Set(["task-a"]));

      // Subsequent call should NOT re-read the deleted-task's run file
      // because the file snapshot is preserved (no mtime/size change)
      const usage = await aggregator.getTaskUsage();
      expect(usage["deleted-task"]).toBeUndefined();
      expect(usage["task-a"]).toMatchObject({ totalTokens: 150, runCount: 1 });
    });

    it("works correctly with multiple runs per pruned task", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });
      await writeRun("run-2.json", "task-b", { input: 200, output: 100 });
      await writeRun("run-3.json", "task-b", { input: 300, output: 150 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      await aggregator.getTaskUsage();

      // Prune task-b which has 2 run files
      const pruned = aggregator.pruneStaleEntries(new Set(["task-a"]));
      expect(pruned).toBe(1); // 1 task ID pruned (even though 2 files)

      const usage = await aggregator.getTaskUsage();
      expect(usage["task-a"]).toMatchObject({ totalTokens: 150, runCount: 1 });
      expect(usage["task-b"]).toBeUndefined();
    });

    it("prune then add new run for a valid task works correctly", async () => {
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });
      await writeRun("run-2.json", "deleted-task", { input: 200, output: 100 });

      const aggregator = new IncrementalTaskUsageAggregator(runsDir);
      await aggregator.getTaskUsage();

      aggregator.pruneStaleEntries(new Set(["task-a"]));

      // Add a new run for the valid task
      await writeRun("run-3.json", "task-a", { input: 50, output: 25 });

      const usage = await aggregator.getTaskUsage();
      expect(usage["task-a"]).toMatchObject({ totalTokens: 225, runCount: 2 });
      expect(usage["deleted-task"]).toBeUndefined();
    });
  });

  // ---------------------------------------------------------------------------
  // Totals accuracy — regression guard
  // ---------------------------------------------------------------------------

  describe("totals accuracy", () => {
    it("maintains accurate totals through a sequence of incremental updates", async () => {
      const aggregator = new IncrementalTaskUsageAggregator(runsDir);

      // Step 1: initial batch
      await writeRun("run-1.json", "task-a", { input: 100, output: 50 });
      await writeRun("run-2.json", "task-a", { input: 200, output: 100 });
      await writeRun("run-3.json", "task-b", { input: 300, output: 150 });

      let usage = await aggregator.getTaskUsage();
      expect(usage["task-a"]).toMatchObject({ totalTokens: 450, runCount: 2 });
      expect(usage["task-b"]).toMatchObject({ totalTokens: 450, runCount: 1 });

      // Step 2: add a run
      await writeRun("run-4.json", "task-a", { input: 50, output: 25 });
      usage = await aggregator.getTaskUsage();
      expect(usage["task-a"]).toMatchObject({ totalTokens: 525, runCount: 3 });

      // Step 3: delete a run
      await unlink(join(runsDir, "run-2.json"));
      usage = await aggregator.getTaskUsage();
      expect(usage["task-a"]).toMatchObject({ totalTokens: 225, runCount: 2 });

      // Step 4: modify a run
      await writeRun("run-1.json", "task-a", { input: 1000, output: 500 });
      usage = await aggregator.getTaskUsage();
      expect(usage["task-a"]).toMatchObject({ totalTokens: 1575, runCount: 2 });

      // Step 5: no changes
      const cached = await aggregator.getTaskUsage();
      expect(cached).toEqual(usage);
    });
  });
});

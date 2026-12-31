import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { saveRun, loadRun, listRuns } from "../../../src/store/runs.js";
import type { RunQuickReviewRecord, RunRecord } from "../../../src/schema/v1.js";

/**
 * `run.quickReview` must survive a save/load round-trip: `loadRun` returns
 * the zod-parsed record, and zod drops keys the schema does not declare.
 */
describe("runs store — quick review round-trip", () => {
  let tmpBase: string;
  let henchDir: string;

  beforeEach(async () => {
    tmpBase = await mkdtemp(join(tmpdir(), "hench-quick-roundtrip-"));
    henchDir = join(tmpBase, ".hench");
    await mkdir(join(henchDir, "runs"), { recursive: true });
  });

  afterEach(async () => {
    await rm(tmpBase, { recursive: true, force: true });
  });

  const makeRun = (overrides: Partial<RunRecord> & { id: string }): RunRecord => ({
    taskId: "task-1",
    taskTitle: "Test task",
    startedAt: "2026-12-30T00:00:00Z",
    status: "completed",
    turns: 1,
    tokenUsage: { input: 100, output: 50 },
    toolCalls: [],
    model: "claude-sonnet-4-6",
    ...overrides,
  });

  const quickReview: RunQuickReviewRecord = {
    model: "claude-opus-5",
    reviews: 3,
    usable: 2,
    failures: ["reviewer 3: the reply held no usable report"],
    omittedFiles: ["src/huge.ts"],
    preRunFiles: ["src/mine.ts"],
    findings: [
      {
        id: "q1", reviewer: 1, title: "Count is off by one", location: "src/a.ts:count",
        severity: "high", verdict: "must-fix", scenario: "[] -> 1", expected: "0",
        outcome: "deferred", reason: "quick review only reports findings for now",
      },
      {
        id: "q2", reviewer: 2, title: "Name reads oddly", severity: "low",
        verdict: "not-worth-fixing", scenario: "reader confusion", outcome: "dropped",
        reason: "the reviewer judged it not-worth-fixing",
      },
    ],
    reviewersByFile: { "src/a.ts": 1 },
    reviewersByTitle: { "count is off by one": 1, "name reads oddly": 1 },
    durationMs: 41_250,
    spend: { turns: 2, input: 9000, output: 800, cacheCreationInput: 0, cacheReadInput: 0 },
    costUsd: 0.195,
    reportPath: "/proj/.hench/reviews/run-q-quick.json",
  };

  it("loads a run's quick review block exactly as it was saved", async () => {
    await saveRun(henchDir, makeRun({ id: "run-q", quickReview }));

    expect((await loadRun(henchDir, "run-q")).quickReview).toEqual(quickReview);
  });

  it("keeps the stage of a running step, the fix's repair and its checks", async () => {
    const running: RunQuickReviewRecord = {
      ...quickReview,
      stage: "checking",
      fix: {
        vendor: "claude", model: "m", findings: ["q1"], changedFiles: ["src/a.ts"],
        repair: { after: "check", changedFiles: ["src/a.ts"] },
        checks: [{ passed: false, findings: ["q3"] }, { notRun: "a cost limit was reached", findings: [] }],
      },
    };
    await saveRun(henchDir, makeRun({ id: "run-stage", quickReview: running }));

    expect((await loadRun(henchDir, "run-stage")).quickReview).toEqual(running);
  });

  it("keeps fields a later build adds", async () => {
    const later = { ...quickReview, fix: { changedFiles: ["src/a.ts"], later: 1 }, later: { verdict: "pass" } };
    await saveRun(henchDir, makeRun({ id: "run-later", quickReview: later as RunQuickReviewRecord }));

    expect((await loadRun(henchDir, "run-later")).quickReview).toEqual(later);
  });

  it("loads an older record with no quick review block", async () => {
    await writeFile(
      join(henchDir, "runs", "run-old.json"),
      JSON.stringify(makeRun({ id: "run-old" })),
      "utf-8",
    );

    const runs = await listRuns(henchDir);

    expect(runs.map((r) => r.id)).toContain("run-old");
    expect((await loadRun(henchDir, "run-old")).quickReview).toBeUndefined();
  });
});

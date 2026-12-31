import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import type {
  RunQuickReviewFinding,
  RunQuickReviewRecord,
  RunRecord,
  RunReviewRecord,
} from "../../../../src/schema/index.js";
import { saveRun } from "../../../../src/store/runs.js";
import { initConfig } from "../../../../src/store/config.js";
import type { ReviewReport } from "../../../../src/agent/analysis/adversarial-review.js";

/**
 * `hench review pending` is the only surface on which a deferred finding is
 * reachable after the run. These tests pin the two things that makes it worth
 * having: the finding's evidence survives the round trip to disk, and the
 * three "nothing to show" states stay distinguishable — a run that was never
 * reviewed must never read like a review that found nothing.
 */
describe("hench review pending", () => {
  let projectDir: string;
  let henchDir: string;
  let logSpy: ReturnType<typeof vi.spyOn>;

  const reportPath = (): string => join(henchDir, "reviews", "run-001.json");

  const makeRun = (review?: RunReviewRecord): RunRecord => ({
    id: "run-001",
    taskId: "task-42",
    taskTitle: "Refresh task claims during a run",
    startedAt: "2026-09-22T00:00:00.000Z",
    finishedAt: "2026-09-22T00:01:00.000Z",
    status: "completed",
    turns: 5,
    tokenUsage: { input: 1000, output: 500 },
    toolCalls: [],
    model: "sonnet",
    ...(review ? { review } : {}),
  });

  const cleanReview = (over: Partial<Extract<RunReviewRecord, { model: string }>> = {}) =>
    ({
      model: "claude-opus-5",
      resumedSession: true,
      findingCount: 2,
      unresolvedCount: 0,
      unrepairedMustFixCount: 0,
      failedActionCount: 0,
      fixesApplied: true,
      reportPath: reportPath(),
      ...over,
    }) satisfies RunReviewRecord;

  /** A report as it exists on disk *after* the run has parked its findings. */
  const parkedReport = (): ReviewReport => ({
    taskId: "task-42",
    fixesApplied: true,
    summary: "Attacked the claim refresh path and the worktree fallback.",
    findings: [
      {
        title: "Refresh writes an empty holder pid",
        location: "src/process/claims.ts:88",
        severity: "critical",
        verdict: "must-fix",
        scenario: "Refresh runs mid-claim -> pid is blank -> the claim never expires",
        action: "fixed",
        disposition: "fixed",
      },
      {
        title: "Stale claim survives a crashed worktree",
        location: "src/process/claims.ts:140",
        severity: "high",
        verdict: "should-fix",
        scenario: "Worktree is SIGKILLed -> claim outlives it -> the task is never picked up",
        action: "dropped",
        disposition: "deferred",
      },
    ],
  });

  const writeReport = async (report: ReviewReport): Promise<void> => {
    await mkdir(join(henchDir, "reviews"), { recursive: true });
    await writeFile(reportPath(), JSON.stringify(report, null, 2), "utf-8");
  };

  const printed = (): string =>
    logSpy.mock.calls.map((call) => String(call[0] ?? "")).join("\n");

  beforeEach(async () => {
    projectDir = await mkdtemp(join(tmpdir(), "hench-test-review-"));
    henchDir = join(projectDir, ".hench");
    await initConfig(henchDir);
    await mkdir(join(henchDir, "runs"), { recursive: true });
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(async () => {
    logSpy.mockRestore();
    await rm(projectDir, { recursive: true, force: true });
  });

  it("lists the deferred finding with an id, its severity and its failure scenario", async () => {
    await saveRun(henchDir, makeRun(cleanReview({ deferredCount: 1 })));
    await writeReport(parkedReport());

    const { cmdReview } = await import("../../../../src/cli/commands/review.js");
    await cmdReview(projectDir, ["pending", "run-001"], {});

    const out = printed();
    expect(out).toContain("1 deferred finding(s)");
    // The id addresses the report, so the deferred finding at index 1 is f2 —
    // not f1, which would renumber it against the report it came from.
    expect(out).toContain("f2");
    expect(out).toContain("high/should-fix");
    expect(out).toContain("Stale claim survives a crashed worktree");
    expect(out).toContain("src/process/claims.ts:140");
    expect(out).toContain("the task is never picked up");
  });

  it("does not list findings that were fixed, captured or reasoned away", async () => {
    await saveRun(henchDir, makeRun(cleanReview({ deferredCount: 1 })));
    await writeReport(parkedReport());

    const { cmdReview } = await import("../../../../src/cli/commands/review.js");
    await cmdReview(projectDir, ["pending", "run-001"], {});

    expect(printed()).not.toContain("Refresh writes an empty holder pid");
  });

  it("emits the ids alongside the full finding in JSON mode", async () => {
    await saveRun(henchDir, makeRun(cleanReview({ deferredCount: 1 })));
    await writeReport(parkedReport());

    const { cmdReview } = await import("../../../../src/cli/commands/review.js");
    await cmdReview(projectDir, ["pending", "run-001"], { format: "json" });

    const payload = JSON.parse(printed());
    expect(payload.runId).toBe("run-001");
    expect(payload.deferred).toHaveLength(1);
    expect(payload.deferred[0]).toMatchObject({
      id: "f2",
      severity: "high",
      verdict: "should-fix",
      title: "Stale claim survives a crashed worktree",
      disposition: "deferred",
    });
  });

  it("says plainly when a reviewed run parked nothing", async () => {
    await saveRun(henchDir, makeRun(cleanReview()));
    const report = parkedReport();
    report.findings[1].disposition = "offered";
    report.findings[1].action = "captured";
    report.findings[1].itemId = "itm-9";
    await writeReport(report);

    const { cmdReview } = await import("../../../../src/cli/commands/review.js");
    await cmdReview(projectDir, ["pending", "run-001"], {});

    expect(printed()).toContain("No deferred findings");
  });

  it("refuses a run that was never reviewed rather than reporting an empty queue", async () => {
    await saveRun(henchDir, makeRun());

    const { cmdReview } = await import("../../../../src/cli/commands/review.js");
    await expect(cmdReview(projectDir, ["pending", "run-001"], {})).rejects.toThrow(
      /was not reviewed/,
    );
  });

  it("refuses a run whose reviewer never produced a report", async () => {
    await saveRun(henchDir, makeRun({ failed: "spawn-failed", detail: "CLI too old" }));

    const { cmdReview } = await import("../../../../src/cli/commands/review.js");
    await expect(cmdReview(projectDir, ["pending", "run-001"], {})).rejects.toThrow(
      /spawn-failed/,
    );
  });

  it("names the report it could not read rather than claiming no findings", async () => {
    await saveRun(henchDir, makeRun(cleanReview({ deferredCount: 1 })));
    // No report file written.

    const { cmdReview } = await import("../../../../src/cli/commands/review.js");
    await expect(cmdReview(projectDir, ["pending", "run-001"], {})).rejects.toThrow(
      /Could not read the review report/,
    );
  });

  it("lists a moved project's findings, ignoring the stale absolute path on the record", async () => {
    // `reportPath` is absolute, so a project that moved on disk is exactly the
    // case where it is stale — the command used to prefer it and fail with
    // "Could not read the review report" for a report sitting right there in
    // the new .hench/reviews/ under its own run id.
    await saveRun(
      henchDir,
      makeRun(
        cleanReview({
          deferredCount: 1,
          reportPath: join(tmpdir(), "where-the-project-used-to-be", ".hench", "reviews", "run-001.json"),
        }),
      ),
    );
    await writeReport(parkedReport());

    const { cmdReview } = await import("../../../../src/cli/commands/review.js");
    await cmdReview(projectDir, ["pending", "run-001"], {});

    const out = printed();
    expect(out).toContain("1 deferred finding(s)");
    expect(out).toContain("Stale claim survives a crashed worktree");
  });

  it("falls back to the recorded path when the canonical location holds nothing", async () => {
    // The other direction: a report an operator or a future layout put
    // somewhere else is still reachable, which is why the stored path is kept
    // as a fallback rather than dropped.
    const elsewhere = join(projectDir, "archived-reviews");
    await mkdir(elsewhere, { recursive: true });
    const storedPath = join(elsewhere, "run-001.json");
    await writeFile(storedPath, JSON.stringify(parkedReport(), null, 2), "utf-8");
    await saveRun(henchDir, makeRun(cleanReview({ deferredCount: 1, reportPath: storedPath })));
    // Nothing at .hench/reviews/run-001.json.

    const { cmdReview } = await import("../../../../src/cli/commands/review.js");
    await cmdReview(projectDir, ["pending", "run-001"], { format: "json" });

    const payload = JSON.parse(printed());
    expect(payload.reportPath).toBe(storedPath);
    expect(payload.deferred).toHaveLength(1);
  });

  it("names both failures when neither the canonical nor the stored report can be read", async () => {
    // The canonical read is tried first, so reporting only its outcome says
    // "no report" while a malformed one sits at the stored path — sending the
    // operator to look for a file that is already there and unusable.
    const elsewhere = join(projectDir, "archived-reviews");
    await mkdir(elsewhere, { recursive: true });
    const storedPath = join(elsewhere, "run-001.json");
    await writeFile(storedPath, "{ not a review report", "utf-8");
    await saveRun(henchDir, makeRun(cleanReview({ deferredCount: 1, reportPath: storedPath })));
    // Nothing at .hench/reviews/run-001.json.

    const { cmdReview } = await import("../../../../src/cli/commands/review.js");
    const err = await cmdReview(projectDir, ["pending", "run-001"], {}).catch((e) => e);

    expect(err.suggestion).toContain("No review report at");
    expect(err.suggestion).toContain(storedPath);
    expect(err.suggestion).toContain("not a usable report");
  });

  it("requires a run id", async () => {
    const { cmdReview } = await import("../../../../src/cli/commands/review.js");
    await expect(cmdReview(projectDir, ["pending"], {})).rejects.toThrow(/Missing run ID/);
  });

  it("rejects an unknown subcommand", async () => {
    const { cmdReview } = await import("../../../../src/cli/commands/review.js");
    await expect(cmdReview(projectDir, ["capture", "run-001"], {})).rejects.toThrow(
      /Unknown review subcommand/,
    );
  });

  describe("quick review findings", () => {
    const quickFindings = (): RunQuickReviewFinding[] => [
      {
        id: "q1", reviewer: 1, title: "Claim refresh races the release", location: "src/process/claims.ts:60",
        severity: "high", verdict: "must-fix", scenario: "release lands between read and write -> claim revived",
        expected: "refresh re-checks the holder", outcome: "deferred", reason: "quick review only reports findings for now",
      },
      {
        id: "q2", reviewer: 2, title: "Variable name", severity: "low", verdict: "not-worth-fixing",
        scenario: "none", outcome: "dropped", reason: "the reviewer judged it not-worth-fixing",
      },
    ];
    const quickRecord = (over: Partial<RunQuickReviewRecord> = {}): RunQuickReviewRecord => ({
      model: "claude-opus-5", reviews: 3, usable: 3, findings: quickFindings(), ...over,
    });
    const writeQuickReport = async (findings = quickFindings()): Promise<string> => {
      await mkdir(join(henchDir, "reviews"), { recursive: true });
      const path = join(henchDir, "reviews", "run-001-quick.json");
      await writeFile(path, JSON.stringify({ runId: "run-001", model: "claude-opus-5", findings }), "utf-8");
      return path;
    };
    const saveQuickRun = (quickReview: RunQuickReviewRecord, review?: RunReviewRecord) =>
      saveRun(henchDir, { ...makeRun(review), quickReview });

    it("lists a quick-reviewed run's deferred findings by their q ids, with the way to capture one", async () => {
      await saveQuickRun(quickRecord());
      const path = await writeQuickReport();

      const { cmdReview } = await import("../../../../src/cli/commands/review.js");
      await cmdReview(projectDir, ["pending", "run-001"], {});

      const out = printed();
      expect(out).toContain("1 deferred quick review finding(s) from run run-001");
      expect(out).toContain(`Quick review record: ${path}`);
      expect(out).toContain("q1  [high/must-fix] Claim refresh races the release");
      expect(out).toContain("claim revived");
      expect(out).not.toContain("Variable name");
      expect(out).toContain('"capture q1 from run run-001"');
    });

    it("lists a problem several reviewers reported once, by its worst rating, naming the others", async () => {
      const first = { ...quickFindings()[0]!, severity: "low", title: "Stale claim" };
      const worst = { ...first, sameAs: "q1", severity: "critical", title: "Claim refresh races" };
      const findings: RunQuickReviewFinding[] = [
        first,
        { ...worst, id: "q2", verdict: "should-fix", title: "Claim revived" },
        { ...worst, id: "q3" },
        { ...worst, id: "q4", title: "Equally bad" },
        { ...worst, id: "q5", outcome: "dropped" },
      ];
      await saveQuickRun(quickRecord({ findings }));
      await writeQuickReport(findings);

      const { cmdReview } = await import("../../../../src/cli/commands/review.js");
      await cmdReview(projectDir, ["pending", "run-001"], {});
      const out = printed();
      expect(out).toContain("1 deferred quick review problem(s) from run run-001");
      expect(out.match(/Claim refresh races/g)).toHaveLength(1);
      expect(out).toContain("q3  [critical/must-fix] Claim refresh races");
      expect(out).toMatch(/also reported as: q1 "Stale claim", q2 "Claim revived", q4 "Equally bad"$/m);
    });

    it("gives each deferred quick finding what a PRD capture needs in JSON mode", async () => {
      await saveQuickRun(quickRecord());
      await writeQuickReport();

      const { cmdReview } = await import("../../../../src/cli/commands/review.js");
      await cmdReview(projectDir, ["pending", "run-001"], { format: "json" });

      const payload = JSON.parse(printed());
      expect(payload.quick.source).toBe("report");
      expect(payload.quick.deferred).toEqual([expect.objectContaining({
        id: "q1",
        title: "Claim refresh races the release",
        location: "src/process/claims.ts:60",
        severity: "high",
        verdict: "must-fix",
        scenario: "release lands between read and write -> claim revived",
        expected: "refresh re-checks the holder",
      })]);
    });

    it("lists the review pass's f ids and the quick review's q ids side by side", async () => {
      await saveQuickRun(quickRecord(), cleanReview({ deferredCount: 1 }));
      await writeReport(parkedReport());
      await writeQuickReport();

      const { cmdReview } = await import("../../../../src/cli/commands/review.js");
      await cmdReview(projectDir, ["pending", "run-001"], { format: "json" });

      const payload = JSON.parse(printed());
      expect(payload.deferred.map((f: { id: string }) => f.id)).toEqual(["f2"]);
      expect(payload.quick.deferred.map((f: { id: string }) => f.id)).toEqual(["q1"]);
    });

    it("still lists the quick findings when the review pass's report is missing", async () => {
      await saveQuickRun(quickRecord(), cleanReview({ deferredCount: 1 }));
      await writeQuickReport();
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const { cmdReview } = await import("../../../../src/cli/commands/review.js");
      await cmdReview(projectDir, ["pending", "run-001"], {});

      expect(printed()).toContain("q1  [high/must-fix]");
      errSpy.mockRestore();
      warnSpy.mockRestore();
    });

    it("falls back to the run record when the quick report file is gone", async () => {
      await saveQuickRun(quickRecord());

      const { cmdReview } = await import("../../../../src/cli/commands/review.js");
      await cmdReview(projectDir, ["pending", "run-001"], {});

      const out = printed();
      expect(out).toContain("q1  [high/must-fix]");
      expect(out).toContain("Quick review record: the run record (No quick review report at");
    });

    it("says the quick reviewers found nothing and names no report file", async () => {
      // A step that found nothing writes no report.
      await saveQuickRun(quickRecord({ findings: [] }));

      const { cmdReview } = await import("../../../../src/cli/commands/review.js");
      await cmdReview(projectDir, ["pending", "run-001"], {});

      const out = printed();
      expect(out).toContain("The quick reviewers found nothing in run run-001, so no report was written.");
      expect(out).toContain("Quick review record: the run record");
      expect(out).not.toContain("-quick.json");
    });

    it("leaves reportPath out of JSON when the quick reviewers found nothing", async () => {
      await saveQuickRun(quickRecord({ findings: [] }));

      const { cmdReview } = await import("../../../../src/cli/commands/review.js");
      await cmdReview(projectDir, ["pending", "run-001"], { format: "json" });

      const payload = JSON.parse(printed());
      expect(payload.quick).not.toHaveProperty("reportPath");
      expect(payload.quick).toMatchObject({ source: "run-record", deferred: [] });
    });

    it("names the quick report file in JSON only when it was read", async () => {
      await saveQuickRun(quickRecord());
      const path = await writeQuickReport();

      const { cmdReview } = await import("../../../../src/cli/commands/review.js");
      await cmdReview(projectDir, ["pending", "run-001"], { format: "json" });

      expect(JSON.parse(printed()).quick.reportPath).toBe(path);
    });

    it("says the quick review did not run rather than listing nothing", async () => {
      await saveQuickRun(quickRecord({ usable: 0, findings: [], notRun: "none of the 3 reviewer(s) returned a usable report" }));

      const { cmdReview } = await import("../../../../src/cli/commands/review.js");
      await cmdReview(projectDir, ["pending", "run-001"], {});

      expect(printed()).toContain("Quick review for run run-001 did not run: none of the 3 reviewer(s)");
    });
  });
});

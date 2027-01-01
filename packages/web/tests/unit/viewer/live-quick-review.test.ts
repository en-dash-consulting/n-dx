// @vitest-environment jsdom
/**
 * Quick review on the running-task page: the stage while it runs, what became
 * of the fix and each finding afterwards, and that a run with only this step
 * says nothing about an adversarial review.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { LiveTaskRun, LiveTaskSnapshot, RunEventLine } from "../../../src/viewer/hooks/use-live-task.js";
import { LiveTaskView } from "../../../src/viewer/views/live-task.js";
import { afterRunItems } from "../../../src/viewer/views/live-task-model.js";
import { hasReview, hasReviewPass, reviewStages, reviewTabMarker } from "../../../src/viewer/views/live-review-model.js";
import {
  QUICK_REVIEW_EVENT_PREFIX,
  quickCostLine,
  quickNotes,
  quickOutcomeCounts,
  quickProblems,
  quickProblemsLine,
  quickReportedBy,
  quickReportersLine,
  quickResult,
  quickReviewOf,
  quickStages,
} from "../../../src/viewer/views/live-quick-review-model.js";

type Quick = Record<string, unknown>;

function run(quickReview: Quick | null, over: Partial<LiveTaskRun> = {}): LiveTaskRun {
  return {
    runId: "r1", status: "running", startedAt: "2026-10-01T10:00:00.000Z", finishedAt: null,
    lastActivityAt: "2026-10-01T10:09:50.000Z", heartbeatAgeMs: 10_000, stale: false, turns: 4,
    tokens: { input: 1, output: 1, cacheCreationInput: 0, cacheReadInput: 0, total: 2 },
    costUsd: 0.42, tokensPerSecond: null, model: "m", vendor: "claude", weight: null,
    worktreeRoot: "/repo", branch: "b", startHead: null, pid: 1, startedFrom: "terminal", resetDeferred: false,
    outcome: null, review: null, reviewPlan: null, reviewSpend: null, reviewReport: null, quickReview, logTail: [], ...over,
  };
}

const FINISHED: Partial<LiveTaskRun> = { status: "completed", finishedAt: "2026-10-01T10:05:00.000Z", pid: null, startedFrom: null };
const PLAN = { model: "claude-opus-5", modelSource: "flag", optional: false };

/** The event hench sends when the fix session starts, on the review pass's kind. */
const FIX_EVENT: RunEventLine = { seq: 1, kind: "review_started", at: "2026-10-01T10:00:05.000Z", summary: "Quick review fix: claude fixing 2 finding(s)" };
const PASS_EVENT: RunEventLine = { ...FIX_EVENT, seq: 2, summary: "Adversarial review started on m" };

const FINDINGS = [
  { id: "q1", reviewer: 1, title: "Race on save", location: "a.ts:3", severity: "high", verdict: "must-fix", scenario: "two writers", outcome: "fixed", reason: "locked it" },
  { id: "q2", reviewer: 2, title: "Missing log", location: "b.ts", severity: "low", verdict: "should-fix", scenario: "silent", outcome: "deferred", reason: "nobody settled it" },
  { id: "q3", reviewer: 2, title: "Style", severity: "low", verdict: "not-worth-fixing", scenario: "taste", outcome: "dropped", reason: "a matter of taste" },
];
const KEPT: Quick = {
  model: "m", reviews: 3, usable: 2, failures: ["reviewer 3: timed out"], findings: FINDINGS, durationMs: 200_000, costUsd: 1.16,
  fix: { vendor: "claude", model: "m", findings: ["q1", "q2"], changedFiles: ["a.ts"], checks: [{ passed: true, findings: [] }] },
};
/** Two problems in six findings; the reports of the second did not all end the same way. */
const REPEATED: Quick = {
  ...KEPT,
  findings: [
    ["q1", 1, "Race"], ["q2", 1, "Leak"], ["q3", 1, "Race again", "q1"], ["q4", 2, "Race too", "q1"],
    ["q5", 2, "Leak too", "q2"], ["q6", 3, "Leak skipped", "q2", "dropped"],
  ].map(([id, reviewer, title, sameAs, outcome = "fixed"]) =>
    ({ id, reviewer, title, verdict: "must-fix", outcome, reason: `why ${id}`, sameAs })),
};
const withFix =(fix: Quick): Quick => ({ ...KEPT, fix: { ...(KEPT.fix as Quick), ...fix } });
const read = (quick: Quick) => quickReviewOf(run(quick))!;

const NOT_UNDONE = "The run stopped before it completed the task, and the fix was not undone. " +
  "Look for it in the last commit, the index and the working tree.";

describe("reading a quick review", () => {
  it("places the step among its four stages, with the real number of reviewers", () => {
    const rows = quickStages(read({ stage: "testing", reviews: 3 }));
    expect(rows.map((r) => [r.label, r.state])).toEqual([
      ["Reviewing. Three fresh reviewers read the change.", "done"],
      ["Fixing what they found", "done"],
      ["Validating the fix", "current"],
      ["Checking the fix", "pending"],
    ]);
    expect(quickStages(read({ reviews: 1 }))[0].label).toBe("Reviewing. One fresh reviewer reads the change.");
    expect(quickStages(read({ reviews: 7 }))[0].label).toContain("7 fresh reviewers");
    expect(quickStages(read({}))[0].label).toBe("Reviewing. Fresh reviewers read the change.");
  });

  it("says what became of the fix", () => {
    const line = (quick: Quick) => { const r = quickResult(read(quick)); return [r.line, r.reason]; };
    expect(line(KEPT)).toEqual(["The fix was kept. It passed validation and the check.", null]);
    expect(line(withFix({ checks: [{ notRun: "cost limit reached", findings: [] }] })))
      .toEqual(["Kept, but nobody checked the fix.", "Cost limit reached"]);
    expect(line(withFix({ checks: undefined }))).toEqual(["Kept, but nobody checked the fix.", "The run recorded no check."]);
    expect(line(withFix({ undone: "validation failed", checks: [{ passed: true, findings: [] }] })))
      .toEqual(["The fix was undone. The change itself is as it was.", "Validation failed"]);
    expect(line(withFix({ notStarted: "the tree was changed before the run" })))
      .toEqual(["No fix session ran.", "The tree was changed before the run"]);
    expect(line({ usable: 3, findings: [FINDINGS[2]] })).toEqual(["Nothing to fix.", null]);
    expect(line({ usable: 3, findings: [FINDINGS[0]] })[0]).toBe("No fix session ran.");
    expect(line({ notRun: "no change to review" })).toEqual(["Quick review did not run.", "No change to review"]);
    expect(line(withFix({ changedFiles: [] }))[0]).toBe("The fix session changed no file.");
  });

  it("never calls a fix that could not be undone kept", () => {
    const error = "validation failed, and the fix could not be undone: EACCES";
    for (const fix of [{ error, checks: undefined }, { error, checks: [{ passed: true }] }, { error, checks: [{ passed: false }] }]) {
      expect(quickResult(read(withFix(fix)))).toEqual({ line: "The fix failed and is still in the change.", reason: error.replace("v", "V"), warn: true });
    }
  });

  it("says where to look for a fix that was not undone, with its files and patch", () => {
    const held = { reason: "could not be undone (EACCES): validation failed", files: ["a.ts", "b.ts"] };
    const quick = read(withFix({ held, undonePatch: ".hench/reviews/r1.patch" }));
    expect(quickResult(quick)).toEqual({
      line: NOT_UNDONE,
      reason: "The fix could not be undone (EACCES): validation failed",
      warn: true,
    });
    expect(quickNotes(quick)).toEqual([
      "reviewer 3: timed out",
      "Files the fix changed: a.ts, b.ts",
      "The fix's changes are saved at .hench/reviews/r1.patch",
    ]);
    // Its files could not be told, so the record names none.
    const unknown = read(withFix({ held: { files: [] }, changedFiles: [] }));
    expect(quickResult(unknown)).toMatchObject({ line: NOT_UNDONE, reason: "The run recorded no reason." });
    expect(quickNotes(unknown)).toEqual(["reviewer 3: timed out", "Files the fix changed: not known"]);
    // The run was stopped before the full test gate passed: the fix did not fail.
    const stopped = read(withFix({ held: { reason: "was left as it is, because the run was stopped", files: ["a.ts"] } }));
    expect(quickResult(stopped)).toEqual({
      line: NOT_UNDONE, reason: "The fix was left as it is, because the run was stopped", warn: true,
    });
  });

  it("says an undone fix is gone and the ignore rules need attention when git shows ignored files", () => {
    const quick = read(withFix({
      undone: "validation failed", undonePatch: "p.patch", changedFiles: [],
      held: { reason: "was undone, but git shows a.log", files: [] },
    }));
    expect(quickResult(quick)).toEqual({
      line: "The fix was undone, but git shows files it ignored before, so the task was not completed. " +
        "Put the ignore rules back, then commit the task's work without those files.",
      reason: "The fix was undone, but git shows a.log",
      warn: true,
    });
    expect(quickNotes(quick)).toEqual(["reviewer 3: timed out", "What the undo took out is saved at p.patch"]);
  });

  it("lists the files the reviewers were not shown, by reason", () => {
    expect(quickNotes(read({ omittedFiles: ["big.ts"], preRunFiles: ["old.ts", "older.ts"] }))).toEqual([
      "Left out of the reviewers' diff, which was too long: big.ts",
      "Left out of the reviewers' diff, because they may hold changes from before the run: old.ts, older.ts",
    ]);
    expect(quickNotes(read({}))).toEqual([]);
  });

  it("names validation, not tests, when it failed after the undo", () => {
    expect(quickNotes(read({ fix: { undone: "x", undoneValidation: "no change", undonePatch: "p.patch" } })))
      .toEqual(["Validation failed after the undo: no change", "What the undo took out is saved at p.patch"]);
  });

  it("says how many reported, the cost and the time, and what was not recorded", () => {
    expect(quickReportersLine(read(KEPT))).toBe("2 of 3 reviewers reported");
    expect(quickReportersLine(read({}))).toBeNull();
    expect(quickCostLine(read(KEPT))).toMatch(/^Cost \$1\.16 · took 3m 20s$/);
    expect(quickCostLine(read({}))).toBe("Cost not recorded · time not recorded");
  });

  it("groups the findings the fix session says are one problem", () => {
    const quick = read(REPEATED);
    expect(quick.findings).toHaveLength(6);
    expect(quickProblemsLine(quick)).toBe("2 problems in 6 findings");
    expect(quickOutcomeCounts(quick).map((c) => [c.outcome, c.count])).toEqual([["fixed", 2]]);
    expect(quickProblems(quick).map((p) => [p.finding.id, p.repeats.map((f) => f.id), quickReportedBy(p), p.mixed])).toEqual([
      // One reviewer reported the first problem twice.
      ["q1", ["q3", "q4"], "reported by 2 reviewers", false],
      ["q2", ["q5", "q6"], "reported by 3 reviewers", true],
    ]);
  });

  it("shows a problem by its highest severity, then strongest verdict, then first report", () => {
    const shown = (...ratings: Array<[string?, string?]>) => {
      const quick = read({ findings: ratings.map(([severity, verdict], i) =>
        ({ id: `q${i + 1}`, title: "T", severity, verdict, outcome: "fixed", ...(i > 0 ? { sameAs: "q1" } : {}) })) });
      const [problem] = quickProblems(quick);
      return [problem!.finding.id, problem!.repeats.map((f) => f.id)];
    };
    expect(shown(["low", "must-fix"], ["high", "should-fix"], ["critical", "should-fix"])).toEqual(["q3", ["q1", "q2"]]);
    expect(shown(["high", "should-fix"], ["high", "must-fix"], ["high", "must-fix"])).toEqual(["q2", ["q1", "q3"]]);
    expect(shown([undefined, undefined], ["odd", "odd"], ["low", "out-of-scope"])).toEqual(["q3", ["q1", "q2"]]);
    // Problems keep the order they were first reported in.
    const two = read({ findings: [{ id: "q1", severity: "low" }, { id: "q2", severity: "high" }, { id: "q3", severity: "critical", sameAs: "q1" }] });
    expect(quickProblems(two).map((p) => p.finding.id)).toEqual(["q3", "q2"]);
  });

  it("does not call an unrecorded list of changed files empty", () => {
    const line = (fix: Quick) => quickResult(read(withFix({ changedFiles: undefined, ...fix }))).line;
    expect(line({ checks: undefined })).toBe("What the fix changed was not recorded.");
    expect(line({})).toBe("The fix was kept. It passed validation and the check.");
  });

  it("reads a sameAs that names no earlier finding as absent", () => {
    const odd = read({ findings: ["q1", "q9", "q4", 4].map((sameAs, i) => ({ id: `q${i + 1}`, title: "T", outcome: "fixed", sameAs })) });
    expect(quickProblems(odd)).toHaveLength(4);
    expect(quickProblemsLine(odd)).toBeNull();
    expect(quickProblemsLine(read(KEPT))).toBeNull();
    expect(quickReportedBy(quickProblems(read(KEPT))[0]!)).toBeNull();
  });

  it("does not mistake the fix session's events for a review pass", () => {
    const quickOnly = run({ stage: "fixing", reviews: 3 });
    expect(hasReviewPass(quickOnly, [FIX_EVENT])).toBe(false);
    expect(hasReview(quickOnly, [FIX_EVENT])).toBe(true);
    expect(afterRunItems(quickOnly, [FIX_EVENT]).map((i) => [i.key, i.state])).toEqual([["gates", "pending"], ["quick-review", "running"]]);
    // With a pass still to come, the pass waits.
    const both = run({ ...KEPT }, { reviewPlan: PLAN });
    expect(reviewTabMarker(both, [FIX_EVENT])).toBe("waiting");
    expect(reviewTabMarker(both, [FIX_EVENT, PASS_EVENT])).toBe("running");
  });

  it("recognises the events hench sends for the fix session", () => {
    const source = readFileSync(resolve(import.meta.dirname, "../../../../hench/src/agent/lifecycle/cli-loop.ts"), "utf-8");
    const summaries = [...source.matchAll(/emitRunEvent\(\s*"review_started",\s*`([^$`]*)/g)].map((m) => m[1]);
    expect(summaries.filter((s) => s.startsWith(QUICK_REVIEW_EVENT_PREFIX))).toHaveLength(2);
  });

  it("puts the run's Review stage where the quick review is", () => {
    const states = (r: LiveTaskRun) => reviewStages(r, [FIX_EVENT]).map((s) => s.state);
    expect(states(run({ stage: "fixing" }))).toEqual(["done", "done", "current", "pending"]);
    expect(states(run(KEPT))).toEqual(["done", "done", "done", "current"]);
    expect(states(run(KEPT, { reviewPlan: PLAN }))).toEqual(["done", "done", "current", "pending"]);
    expect(states(run({ stage: "fixing" }, { ...FINISHED, status: "failed" }))).toEqual(["done", "done", "stopped", "pending"]);
    expect(states(run(KEPT, FINISHED))).toEqual(["done", "done", "done", "done"]);
  });
});

describe("the page of a run with a quick review", () => {
  let root: HTMLDivElement;
  let current: LiveTaskRun;
  /** The live feed's verdict on the run, or null when the feed does not list it. */
  let liveness: string | null;

  beforeEach(() => {
    liveness = null;
    vi.useFakeTimers();
    root = document.createElement("div");
    document.body.appendChild(root);
    history.replaceState(null, "", "/live/task/t1");
    vi.stubGlobal("WebSocket", class { onmessage = null; onopen = null; onclose = null; close() {} });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const u = String(url);
      const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
      if (u.startsWith("/api/live/task/")) {
        const snapshot: LiveTaskSnapshot = { generatedAt: "", taskId: "t1", task: null, runs: [current], maxTurns: null, prdLayout: "v2" };
        return answer(snapshot);
      }
      if (u === "/api/live" && liveness) {
        return answer({ runs: [{ runId: "r1", taskId: "t1", liveness }], jobs: [], counts: { running: 1, stale: 0, jobs: 0 } });
      }
      if (u.includes("/events")) return answer({ available: true, events: [FIX_EVENT], next: 1, more: false });
      return answer({});
    }));
  });

  afterEach(() => {
    render(null, root);
    root.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const tabs = () => [...root.querySelectorAll<HTMLButtonElement>("[role=tab]")];

  async function open(r: LiveTaskRun, tab = "Review") {
    current = r;
    act(() => { render(h(LiveTaskView, { taskId: "t1", navigateTo: vi.fn() }), root); });
    await settle();
    await settle();
    const button = tabs().find((t) => t.textContent?.startsWith(tab));
    if (button) await act(async () => { button.click(); });
  }

  const section = () => root.querySelector<HTMLElement>(".live-quick");
  const now = () => section()?.querySelector("[aria-current=step]")?.textContent;

  it("shows the current stage and follows it without a reload", async () => {
    await open(run({ stage: "reviewing", reviews: 3, usable: 0, findings: [] }));
    expect(now()).toBe("Reviewing. Three fresh reviewers read the change. (current)");
    expect(section()!.textContent).not.toContain("reported");
    expect(tabs().map((t) => t.textContent)).toContain("Review · running");

    current = run({ stage: "fixing", reviews: 3, usable: 2, findings: FINDINGS });
    await settle(6_000);
    expect(now()).toBe("Fixing what they found (current)");
    expect(section()!.querySelector("[role=status]")!.textContent).toBe("Now: Fixing what they found");
    expect(section()!.textContent).toContain("2 of 3 reviewers reported.");
    // Outcomes are not settled yet.
    expect(section()!.querySelector(".live-finding")).toBeNull();

    current = run(KEPT);
    await settle(6_000);
    expect(section()!.textContent).toContain("The fix was kept.");
  });

  it("shows each finding with its place, severity, outcome and reason, and the cost", async () => {
    await open(run(KEPT, FINISHED));
    const cards = [...section()!.querySelectorAll(".live-finding")].map((c) => c.textContent);
    expect(cards).toHaveLength(3);
    for (const part of ["high", "fixed", "Race on save", "a.ts:3", "locked it"]) expect(cards[0]).toContain(part);
    for (const part of ["left for later", "Missing log", "nobody settled it"]) expect(cards[1]).toContain(part);
    // Opened with the keyboard: a native disclosure.
    expect(section()!.querySelector("details > summary")!.textContent).toBe("1 not worth fixing");
    expect(cards[2]).toContain("a matter of taste");
    expect(section()!.textContent).toContain("Cost $1.16 · took 3m 20s");
    expect(section()!.textContent).toContain("reviewer 3: timed out");
  });

  it("shows a held fix with its reason and files", async () => {
    await open(run(withFix({ held: { reason: "could not be undone (EACCES)", files: ["src/held.ts"] } }), { ...FINISHED, status: "failed" }));
    for (const part of [NOT_UNDONE, "The fix could not be undone (EACCES)", "src/held.ts"]) {
      expect(section()!.textContent).toContain(part);
    }
    expect(section()!.textContent).not.toContain("kept");
  });

  it("lists a problem once with its other reports under it, and each outcome when they differ", async () => {
    await open(run(REPEATED, FINISHED));
    expect(section()!.textContent).toContain("2 problems in 6 findings.");
    const cards = [...section()!.querySelectorAll(".live-finding")];
    expect(cards.map((c) => c.querySelector("h4")!.textContent)).toEqual(["Race", "Leak"]);
    expect(cards[0]!.textContent).toContain("reported by 2 reviewers");
    const repeats = cards.map((c) => c.querySelector("details")!);
    expect(repeats.map((d) => [d.open, d.querySelector("summary")!.textContent])).toEqual([
      [false, "2 more reports of this problem"], [true, "2 more reports of this problem"],
    ]);
    const chips = (d: Element) => [...d.querySelectorAll(".live-chip")].map((c) => c.textContent);
    expect(repeats.map(chips)).toEqual([[], ["fixed", "not worth fixing"]]);
    expect(repeats[1]!.textContent).toContain("Leak skippedwhy q6");

    await act(async () => { tabs().find((t) => t.textContent === "Summary")!.click(); });
    const block = root.querySelector("[aria-labelledby=lt-sum-review-h]")!;
    expect(block.querySelector(".live-summary-counts")!.textContent).toBe("2 fixed");
    expect([...block.querySelectorAll(".live-summary-findings li")].map((l) => l.textContent)).toEqual([
      "Racefixed · reported by 2 reviewers",
      "Leakfixed, fixed, not worth fixing · reported by 3 reviewers",
    ]);
  });

  it("says nothing about an adversarial review when only the quick review ran", async () => {
    await open(run(KEPT, FINISHED));
    expect(root.textContent).not.toMatch(/adversarial|never started|Reviewer log|Review is a gate|--review/i);
    await act(async () => { tabs().find((t) => t.textContent === "Summary")!.click(); });
    const block = root.querySelector("[aria-labelledby=lt-sum-review-h]")!;
    expect(block.textContent).toContain("What the review found");
    expect(block.textContent).toContain("1 fixed1 left for later1 not worth fixing");
    expect(root.textContent).not.toMatch(/adversarial|never started/i);
    const link = [...block.querySelectorAll("a")].find((a) => a.textContent === "Open the Review tab")!;
    await act(async () => { link.click(); });
    expect(section()!.querySelector("h3")!.textContent).toBe("Quick review");
  });

  it("puts the quick review above the review pass when the run has both", async () => {
    await open(run(KEPT, { ...FINISHED, reviewPlan: PLAN }));
    expect(section()!.nextElementSibling!.className).toBe("live-review-pass");
    expect(root.querySelector(".live-review-toggle")).not.toBeNull();
  });

  it("shows no quick review for a run without one", async () => {
    await open(run(null, { ...FINISHED, reviewPlan: PLAN }));
    expect(root.textContent).not.toContain("Quick review");
    expect(root.querySelector(".live-review-toggle")).not.toBeNull();
  });

  it("says the run ended during the step instead of showing it as running", async () => {
    await open(run({ stage: "testing", reviews: 3, usable: 3, findings: FINDINGS }, { ...FINISHED, status: "failed" }));
    expect(section()!.textContent).toContain("The run ended during quick review, at: Validating the fix.");
    expect(now()).toBeUndefined();
  });

  it("says the run ended during the step when its process has died, though the record says running", async () => {
    liveness = "orphaned";
    await open(run({ stage: "testing", reviews: 3, usable: 3, findings: FINDINGS }, { reviewPlan: PLAN }));
    expect(root.querySelector(".live-task-status")!.textContent).toContain("Not running");
    expect(tabs().map((t) => t.textContent)).toContain("Review");
    expect(section()!.textContent).toContain("The run ended during quick review, at: Validating the fix.");
    expect(root.querySelector("[aria-labelledby=lt-after-h]")!.textContent).toContain("The run ended during quick review");
    expect(root.querySelector("[aria-current=step]")).toBeNull();
  });

  it.each([["orphaned", 0], ["unknown", 1], ["live", 1]])("marks a current step on the Work tab unless the run's process has died: %s", async (verdict, marked) => {
    liveness = verdict;
    await open(run({ stage: "testing", reviews: 3 }), "Work");
    expect(root.querySelectorAll(".live-step")).toHaveLength(1);
    expect(root.querySelectorAll(".live-step-current")).toHaveLength(marked);
  });

  it("keeps the stage of a run nobody can verify", async () => {
    liveness = "unknown";
    await open(run({ stage: "testing", reviews: 3, usable: 3, findings: FINDINGS }));
    expect(root.querySelector(".live-task-status")!.textContent).toContain("Unverified");
    expect(now()).toBe("Validating the fix (current)");
    expect(tabs().map((t) => t.textContent)).toContain("Review · running");
  });

  it("shows a critical repeat of a low finding as critical, with the low one under it", async () => {
    await open(run({ usable: 2, findings: [
      { id: "q1", reviewer: 1, title: "Minor", severity: "low", outcome: "deferred" },
      { id: "q2", reviewer: 2, title: "Data loss", severity: "critical", outcome: "deferred", sameAs: "q1" },
    ] }, FINISHED));
    const card = section()!.querySelector(".live-finding")!;
    expect(card.querySelector("header .live-sev")!.textContent).toBe("critical");
    expect(card.querySelector("h4")!.textContent).toBe("Data loss");
    expect(card.querySelector("details li")!.textContent).toBe("lowMinor");
  });

  it("keeps a severity label on one line beside a long outcome", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../../../src/viewer/styles/live.css"), "utf-8");
    const rule = /^\.live-sev \{([^}]*)\}/m.exec(css)![1];
    expect(rule).toMatch(/flex:\s*none/);
    expect(rule).toMatch(/white-space:\s*nowrap/);
  });

  it.each<[string, Quick]>([
    ["an empty record", {}],
    ["fields of other types", { stage: 4, reviews: "3", usable: null, findings: "none", failures: {}, fix: [], costUsd: "1", durationMs: -1 }],
    ["findings with little in them", { usable: 1, findings: [null, 3, {}, { title: 4, outcome: "postponed", severity: "odd" }] }],
    ["a fix of another shape", { findings: [], fix: { changedFiles: "a.ts", checks: [null], undone: { why: 1 } } }],
  ])("renders %s, running and finished", async (_name, quick) => {
    await open(run(quick));
    expect(section()).not.toBeNull();
    await open(run(quick, FINISHED));
    await act(async () => { tabs().find((t) => t.textContent === "Summary")?.click(); });
    expect(root.textContent).toContain("Quick review");
  });

  it("shows an unknown stage and outcome as written", async () => {
    await open(run({ stage: "polishing", reviews: 2 }));
    expect(section()!.textContent).toContain("Now: polishing");
    render(null, root);
    await open(run({ usable: 1, findings: [{ title: "T", outcome: "postponed" }] }, FINISHED));
    expect(section()!.textContent).toContain("postponed");
  });
});

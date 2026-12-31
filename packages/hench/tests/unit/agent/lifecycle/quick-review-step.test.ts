import { describe, it, expect, vi } from "vitest";

/**
 * The quick review step's sequencing alone, with the model calls and the diff
 * stubbed: how many reviewers start and when, what each is given, and what
 * the step leaves on the run when reviewers fail.
 */

import { runQuickReviewStep } from "../../../../src/agent/lifecycle/quick-review-step.js";
import type {
  QuickFixSessionResult,
  QuickReviewReply,
  QuickReviewStepDeps,
} from "../../../../src/agent/lifecycle/quick-review-step.js";
import type { QuickReviewDiff } from "../../../../src/agent/analysis/quick-review.js";
import type { RunRecord } from "../../../../src/schema/index.js";

const SCOPE: QuickReviewDiff = {
  diff: "diff --git a/src/a.ts b/src/a.ts\n+export const a = 1;\n",
  files: ["src/a.ts"],
  testFiles: ["tests/a.test.ts"],
  omittedFiles: [],
};

const reply = (findings: object[]): QuickReviewReply => ({
  text: JSON.stringify({ findings, summary: "attacked a" }),
  tokenUsage: { input: 100, output: 10 },
});

const finding = (title: string, verdict: string) => ({
  title, location: "src/a.ts", severity: "high", verdict, scenario: "x -> y", expected: "z",
});

const newRun = (): RunRecord => ({ id: "run-1" }) as RunRecord;

function deps(overrides: Partial<QuickReviewStepDeps> = {}): QuickReviewStepDeps {
  return {
    run: newRun(),
    reviews: 3,
    model: "claude-opus-5",
    taskTitle: "Add a",
    taskBrief: "Add the constant a.\n\nAcceptance criteria:\n- a is 1",
    base: "0123456789abcdef",
    collect: async () => SCOPE,
    review: async () => reply([]),
    ...overrides,
  };
}

describe("runQuickReviewStep", () => {
  it("starts every reviewer before the first one finishes", async () => {
    const started: number[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const review = vi.fn(async (_prompt: string, reviewer: number) => {
      started.push(reviewer);
      if (started.length === 3) release();
      await gate;
      return reply([]);
    });
    const { record } = await runQuickReviewStep(deps({ reviews: 3, review }));
    expect(started).toEqual([1, 2, 3]);
    expect(record.usable).toBe(3);
  });

  it("gives every reviewer the same message: brief and diff, nothing about the others", async () => {
    const prompts: string[] = [];
    await runQuickReviewStep(deps({
      reviews: 2,
      review: async (prompt) => {
        prompts.push(prompt);
        return reply([finding("A breaks", "must-fix")]);
      },
    }));
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toBe(prompts[1]);
    const prompt = prompts[0]!;
    // The trial prompt is the call's to add: a system prompt on Claude.
    expect(prompt).not.toContain("You are running an adversarial review pass.");
    expect(prompt.startsWith("## Task: Add a")).toBe(true);
    expect(prompt).toContain("- a is 1");
    expect(prompt).toContain("+export const a = 1;");
    expect(prompt).toContain("- tests/a.test.ts");
    expect(prompt).not.toMatch(/reviewer \d|other reviewer|A breaks/i);
  });

  it("records findings with hench's outcome: must-fix and should-fix deferred, the rest dropped", async () => {
    const run = newRun();
    const { record, usage } = await runQuickReviewStep(deps({
      run,
      reviews: 1,
      review: async () => reply([
        finding("A", "must-fix"), finding("B", "should-fix"), finding("C", "not-worth-fixing"),
      ]),
    }));
    expect(run.quickReview).toBe(record);
    expect(record.findings.map((f) => [f.title, f.outcome])).toEqual([
      ["A", "deferred"], ["B", "deferred"], ["C", "dropped"],
    ]);
    expect(record.findings.every((f) => f.reviewer === 1 && f.reason.length > 0)).toBe(true);
    expect(record.notRun).toBeUndefined();
    expect(usage).toEqual([{ input: 100, output: 10 }]);
  });

  it("goes on with the reports it has when one reviewer fails and one is unreadable", async () => {
    const { record } = await runQuickReviewStep(deps({
      reviews: 3,
      review: async (_prompt, reviewer) => {
        if (reviewer === 1) throw new Error("claude exited with code 1");
        if (reviewer === 2) return { text: "I could not decide." };
        return reply([finding("A", "should-fix")]);
      },
    }));
    expect(record.usable).toBe(1);
    expect(record.findings).toHaveLength(1);
    expect(record.failures).toEqual([
      "reviewer 1: claude exited with code 1",
      expect.stringMatching(/^reviewer 2: the reply held no usable report/),
    ]);
    expect(record.notRun).toBeUndefined();
  });

  it("saves an unusable reply and names the file in the failure", async () => {
    const saved: Array<[number, string]> = [];
    const { record } = await runQuickReviewStep(deps({
      reviews: 2,
      review: async (_prompt, reviewer) => (reviewer === 2 ? { text: "$ git diff\n(looping)" } : reply([])),
      saveReply: async (reviewer, text) => {
        saved.push([reviewer, text]);
        return `/p/.hench/reviews/run-1-quick-reviewer-${reviewer}.txt`;
      },
    }));
    expect(saved).toEqual([[2, "$ git diff\n(looping)"]]);
    expect(record.failures).toEqual([
      expect.stringMatching(/^reviewer 2: the reply held no usable report.*; the reply is saved at \/p\/\.hench\/reviews\/run-1-quick-reviewer-2\.txt$/),
    ]);
  });

  it("says so when an unusable reply cannot be saved", async () => {
    const { record } = await runQuickReviewStep(deps({
      reviews: 1,
      review: async () => ({ text: "no json" }),
      saveReply: async () => { throw new Error("EACCES"); },
    }));
    expect(record.failures).toEqual([expect.stringMatching(/; the reply could not be saved: EACCES$/)]);
  });

  it("records a pre-check that throws as the step not running, and starts no reviewer", async () => {
    const review = vi.fn();
    const { record } = await runQuickReviewStep(deps({
      review,
      preflight: async () => { throw new Error("cannot read the spend ledger"); },
    }));
    expect(review).not.toHaveBeenCalled();
    expect(record.notRun).toBe("its pre-check failed: cannot read the spend ledger");
  });

  it("says git reported changes it could not read, not that nothing changed", async () => {
    const review = vi.fn();
    const { record } = await runQuickReviewStep(deps({
      review,
      collect: async () => ({ ...SCOPE, diff: "", files: [], testFiles: [], unreadFiles: ["src/a.ts", "src/b.ts"] }),
    }));
    expect(review).not.toHaveBeenCalled();
    expect(record.notRun).toBe("git reported 2 changed file(s), but none could be read from its diff");
    expect(record.failures).toEqual(["git listed 2 changed file(s) whose diff could not be read: src/a.ts, src/b.ts"]);
  });

  it("names unread files to the reviewers when others could be read", async () => {
    const prompts: string[] = [];
    const { record } = await runQuickReviewStep(deps({
      reviews: 1,
      collect: async () => ({ ...SCOPE, unreadFiles: ["src/b.ts"] }),
      review: async (prompt) => { prompts.push(prompt); return reply([]); },
    }));
    expect(record.notRun).toBeUndefined();
    expect(prompts[0]).toMatch(/diff could not be read[\s\S]*- src\/b\.ts/);
  });

  it("records that the quick review did not run when every reviewer fails", async () => {
    const { record } = await runQuickReviewStep(deps({
      reviews: 2,
      review: async () => { throw new Error("rate limited"); },
    }));
    expect(record.usable).toBe(0);
    expect(record.notRun).toMatch(/none of the 2 reviewer\(s\) returned a usable report/);
    expect(record.failures).toHaveLength(2);
  });

  it("starts no reviewer when the preflight refuses (interrupt, cost limit)", async () => {
    const review = vi.fn();
    const collect = vi.fn(async () => SCOPE);
    const { record } = await runQuickReviewStep(deps({
      review,
      collect,
      preflight: async () => "Run cost limit reached: $1.02 of $1.00",
    }));
    expect(review).not.toHaveBeenCalled();
    expect(collect).not.toHaveBeenCalled();
    expect(record.notRun).toBe("Run cost limit reached: $1.02 of $1.00");
  });

  it("names the files left out of an over-long diff in the prompt and on the run", async () => {
    const prompts: string[] = [];
    const { record } = await runQuickReviewStep(deps({
      reviews: 1,
      collect: async () => ({ ...SCOPE, omittedFiles: ["src/huge.ts"] }),
      review: async (prompt) => { prompts.push(prompt); return reply([]); },
    }));
    expect(record.omittedFiles).toEqual(["src/huge.ts"]);
    expect(prompts[0]).toMatch(/left out because the diff is too long[\s\S]*- src\/huge\.ts/);
  });

  it("records a diff that could not be collected as the step not running", async () => {
    const review = vi.fn();
    const { record } = await runQuickReviewStep(deps({
      review,
      collect: async () => { throw new Error("git diff failed: bad revision"); },
    }));
    expect(review).not.toHaveBeenCalled();
    expect(record.notRun).toBe("could not collect the diff: git diff failed: bad revision");
  });
});

describe("runQuickReviewStep — what it records", () => {
  it("numbers the findings q1, q2, … and counts the reviewers behind each file and title", async () => {
    const { record } = await runQuickReviewStep(deps({
      reviews: 3,
      review: async (_prompt, reviewer) => reply(reviewer === 3
        ? [{ ...finding("Other", "should-fix"), location: "src/b.ts" }]
        : [{ ...finding("A breaks", "must-fix"), location: "src/a.ts:run" }, finding(" a BREAKS ", "must-fix")]),
    }));
    expect(record.findings.map((f) => f.id)).toEqual(["q1", "q2", "q3", "q4", "q5"]);
    // Reviewer 1 reported src/a.ts twice: one reviewer, not two.
    expect(record.reviewersByFile).toEqual({ "src/a.ts": 2, "src/b.ts": 1 });
    expect(record.reviewersByTitle).toEqual({ "a breaks": 2, other: 1 });
  });

  it("charges each call as it returns and records the step's tokens, cost and time", async () => {
    const run = newRun();
    const charged: object[] = [];
    let clock = 1_000;
    let spendSeenByLastCharge: unknown;
    const { record } = await runQuickReviewStep(deps({
      run,
      reviews: 2,
      now: () => (clock += 500),
      review: async () => ({ ...reply([]), tokenUsage: { input: 100, output: 10, cacheReadInput: 40 } }),
      charge: (usage) => {
        charged.push(usage);
        // The record is on the run before the charge, so a spend gate reading
        // the run sees the step's tokens.
        spendSeenByLastCharge = run.quickReview?.spend;
      },
      price: (spend) => spend.output / 100,
    }));
    expect(charged).toHaveLength(2);
    expect(spendSeenByLastCharge).toEqual({ turns: 2, input: 200, output: 20, cacheCreationInput: 0, cacheReadInput: 80 });
    expect(record.spend).toEqual({ turns: 2, input: 200, output: 20, cacheCreationInput: 0, cacheReadInput: 80 });
    expect(record.costUsd).toBeCloseTo(0.2);
    expect(record.durationMs).toBe(500);
  });

  it("writes the findings in full and records where", async () => {
    const written: unknown[] = [];
    const { record } = await runQuickReviewStep(deps({
      reviews: 1,
      review: async () => reply([finding("A", "must-fix")]),
      writeReport: async (findings) => { written.push(findings); return "/p/.hench/reviews/run-1-quick.json"; },
    }));
    expect(written).toEqual([record.findings]);
    expect(record.reportPath).toBe("/p/.hench/reviews/run-1-quick.json");
  });

  it("keeps the findings on the run when the report cannot be written, and writes none for no findings", async () => {
    const failing = await runQuickReviewStep(deps({
      reviews: 1,
      review: async () => reply([finding("A", "must-fix")]),
      writeReport: async () => { throw new Error("EACCES"); },
    }));
    expect(failing.record.reportPath).toBeUndefined();
    expect(failing.record.findings).toHaveLength(1);

    const writeReport = vi.fn(async () => "x");
    await runQuickReviewStep(deps({ reviews: 1, writeReport }));
    expect(writeReport).not.toHaveBeenCalled();
  });
});

describe("runQuickReviewStep: the fix session", () => {
  const session = (over: Partial<QuickFixSessionResult> = {}): QuickFixSessionResult => ({
    vendor: "claude", model: "opus-exec", changedFiles: ["src/a.ts"], ...over,
  });
  const answer = (...results: object[]) => JSON.stringify({ results });

  it("gives one session every must-fix and should-fix finding from all reviewers, numbered, unmerged, and nothing else", async () => {
    const fix = vi.fn(async () => session({
      answer: answer({ n: 1, action: "fixed", reason: "guarded" }, { n: 2, action: "fixed", reason: "same" },
        { n: 3, action: "skipped", reason: "intended" }),
    }));
    const { record } = await runQuickReviewStep(deps({
      reviews: 2,
      review: async (_prompt, reviewer) => reply(reviewer === 1
        ? [finding("A", "must-fix"), finding("C", "not-worth-fixing")]
        : [finding("A", "must-fix"), finding("B", "should-fix")]),
      fix,
    }));
    expect(fix).toHaveBeenCalledTimes(1);
    const [message, given] = fix.mock.calls[0] as unknown as [string, { id: string }[]];
    expect(given.map((f) => f.id)).toEqual(["q1", "q3", "q4"]);
    expect(message).toMatch(/^1\. \[high\/must-fix\] A\n/);
    expect(message).toContain("\n2. [high/must-fix] A\n");
    expect(message).toContain("\n3. [high/should-fix] B\n");
    expect(message).not.toMatch(/\bC\b|Add a|export const/);
    expect(record.findings.map((f) => [f.id, f.outcome, f.reason])).toEqual([
      ["q1", "fixed", "guarded"],
      ["q2", "dropped", "the reviewer judged it not-worth-fixing"],
      ["q3", "fixed", "same"],
      ["q4", "dropped", "the fix session skipped it: intended"],
    ]);
    expect(record.fix).toMatchObject({ vendor: "claude", model: "opus-exec", findings: ["q1", "q3", "q4"], changedFiles: ["src/a.ts"] });
    expect(record.fix?.error).toBeUndefined();
  });

  it("starts no fix session when no finding is must-fix or should-fix", async () => {
    const fix = vi.fn(async () => session());
    const { record } = await runQuickReviewStep(deps({
      reviews: 1, review: async () => reply([finding("C", "not-worth-fixing")]), fix,
    }));
    expect(fix).not.toHaveBeenCalled();
    expect(record.fix).toBeUndefined();
  });

  it("defers every finding with the reason when the session cannot start", async () => {
    for (const fix of [
      async () => session({ notStarted: "a cost limit was reached", changedFiles: [] }),
      async () => { throw new Error("claude not found"); },
    ]) {
      const { record } = await runQuickReviewStep(deps({ reviews: 1, review: async () => reply([finding("A", "must-fix")]), fix }));
      expect(record.findings[0]).toMatchObject({ outcome: "deferred" });
      expect(record.findings[0]!.reason).toMatch(/^the fix session could not start: (a cost limit was reached|claude not found)$/);
      expect(record.fix?.notStarted).toBeDefined();
      expect(record.notRun).toBeUndefined();
    }
  });

  it("defers findings an unreadable or partial answer cannot vouch for, and still records the changed files", async () => {
    const unreadable = await runQuickReviewStep(deps({
      reviews: 1,
      review: async () => reply([finding("A", "must-fix")]),
      fix: async () => session({ answer: "I fixed it.", changedFiles: ["src/a.ts"] }),
    }));
    expect(unreadable.record.findings[0]).toMatchObject({
      outcome: "deferred",
      reason: "the fix session's answer could not be read: it held no JSON object with a results array",
    });
    expect(unreadable.record.fix?.changedFiles).toEqual(["src/a.ts"]);
    expect(unreadable.record.fix?.error).toMatch(/answer could not be read/);

    const crashed = await runQuickReviewStep(deps({
      reviews: 1,
      review: async () => reply([finding("A", "must-fix")]),
      fix: async () => session({ error: "it was stopped: SIGINT", changedFiles: ["src/a.ts"] }),
    }));
    expect(crashed.record.findings[0]).toMatchObject({
      outcome: "deferred", reason: "the fix session's answer could not be read: it was stopped: SIGINT",
    });
    expect(crashed.record.fix?.error).toBe("it was stopped: SIGINT");

    const partial = await runQuickReviewStep(deps({
      reviews: 1,
      review: async () => reply([finding("A", "must-fix"), finding("B", "should-fix")]),
      fix: async () => session({ answer: answer({ n: 2, action: "fixed", reason: "r" }) }),
    }));
    expect(partial.record.findings.map((f) => [f.outcome, f.reason])).toEqual([
      ["deferred", "the fix session's answer left it out"],
      ["fixed", "r"],
    ]);
  });

  it("counts the session's tokens in the step's cost, at its own model, on the run before the report is written", async () => {
    const run = newRun();
    let fixSpendAtWrite: unknown;
    const { record } = await runQuickReviewStep(deps({
      run,
      reviews: 1,
      review: async () => reply([finding("A", "must-fix")]),
      fix: async () => session({
        answer: answer({ n: 1, action: "fixed", reason: "r" }),
        tokenUsage: { input: 1_000, output: 200, cacheReadInput: 50 },
        turns: 4,
      }),
      price: (spend, model) => spend.output / (model === "opus-exec" ? 100 : 10),
      writeReport: async () => { fixSpendAtWrite = run.quickReview?.fix?.spend; return "p"; },
    }));
    expect(record.fix?.spend).toEqual({ turns: 4, input: 1_000, output: 200, cacheCreationInput: 0, cacheReadInput: 50 });
    expect(fixSpendAtWrite).toEqual(record.fix?.spend);
    expect(record.fix?.costUsd).toBeCloseTo(2);
    // Reviewers: 10 output at the review model (/10) = 1; fix: 200 at /100 = 2.
    expect(record.costUsd).toBeCloseTo(3);
  });
});

describe("runQuickReviewStep: testing the fix", () => {
  const answer = JSON.stringify({ results: [{ n: 1, action: "fixed", reason: "guarded" }] });
  const one = { reviews: 1, review: async () => reply([finding("A", "must-fix")]) };
  const failed = (reason: string) => ({ valid: false, reason });

  it("validates once after a fix that changed a file, and not after one that changed none", async () => {
    const validate = vi.fn(async () => ({ valid: true }));
    const { record } = await runQuickReviewStep(deps({
      ...one, validate,
      fix: async () => ({ vendor: "claude", model: "m", changedFiles: ["src/a.ts"], answer }),
    }));
    expect(validate).toHaveBeenCalledTimes(1);
    expect(record.findings[0]).toMatchObject({ outcome: "fixed" });
    expect(record.fix?.repair).toBeUndefined();
    expect(record.fix?.undone).toBeUndefined();

    const notRun = vi.fn(async () => ({ valid: true }));
    await runQuickReviewStep(deps({
      ...one, validate: notRun,
      fix: async () => ({ vendor: "claude", model: "m", changedFiles: [], answer }),
    }));
    expect(notRun).not.toHaveBeenCalled();
  });

  it("sends a failure to the fix session once, with the failing output, and keeps a repair that passes", async () => {
    const validate = vi.fn()
      .mockResolvedValueOnce(failed("Tests failed: expected 1, got 2"))
      .mockResolvedValueOnce({ valid: true });
    const resume = vi.fn(async () => ({
      vendor: "claude", model: "m", changedFiles: ["src/b.ts"], tokenUsage: { input: 10, output: 1 }, turns: 2,
    }));
    const undo = vi.fn(async () => [] as string[]);
    const { record } = await runQuickReviewStep(deps({
      ...one, validate,
      fix: async () => ({
        vendor: "claude", model: "m", changedFiles: ["src/a.ts"], answer,
        tokenUsage: { input: 100, output: 10 }, turns: 3, resume, undo,
      }),
    }));
    expect(resume).toHaveBeenCalledTimes(1);
    const [message] = resume.mock.calls[0] as unknown as [string];
    expect(message).toContain("Tests failed: expected 1, got 2");
    expect(message).not.toMatch(/must-fix|Add a/);
    expect(validate).toHaveBeenCalledTimes(2);
    expect(undo).not.toHaveBeenCalled();
    expect(record.findings[0]).toMatchObject({ outcome: "fixed" });
    expect(record.fix).toMatchObject({ changedFiles: ["src/a.ts", "src/b.ts"], repair: { changedFiles: ["src/b.ts"] } });
    expect(record.fix?.spend).toMatchObject({ turns: 5, input: 110, output: 11 });
  });

  it("undoes the fix after a second failure, defers its findings and records why", async () => {
    const validate = vi.fn(async () => failed("Tests failed: still broken"));
    const resume = vi.fn(async () => ({ vendor: "claude", model: "m", changedFiles: ["src/a.ts"] }));
    const undo = vi.fn(async () => [] as string[]);
    const { record } = await runQuickReviewStep(deps({
      reviews: 1,
      review: async () => reply([finding("A", "must-fix"), finding("B", "should-fix")]),
      validate,
      fix: async () => ({
        vendor: "claude", model: "m", changedFiles: ["src/a.ts"], resume, undo,
        answer: JSON.stringify({ results: [{ n: 1, action: "fixed", reason: "r" }, { n: 2, action: "skipped", reason: "s" }] }),
      }),
    }));
    expect(resume).toHaveBeenCalledTimes(1);
    expect(validate).toHaveBeenCalledTimes(2);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(record.notRun).toBeUndefined();
    expect(record.fix?.undone).toBe("validation failed after the fix and its repair: Tests failed: still broken");
    expect(record.fix?.changedFiles).toEqual([]);
    expect(record.findings.map((f) => [f.outcome, f.reason])).toEqual([
      ["deferred", `the fix was undone: ${record.fix?.undone}`],
      ["deferred", `the fix was undone: ${record.fix?.undone}`],
    ]);
  });

  it("does not validate again after a repair that changed nothing, and hands on the files the undo says to commit", async () => {
    const validate = vi.fn(async () => failed("Tests failed"));
    const { record } = await runQuickReviewStep(deps({
      ...one, validate,
      fix: async () => ({
        vendor: "codex", model: "m", changedFiles: ["src/a.ts"], answer,
        resume: async () => ({ vendor: "codex", model: "m", changedFiles: [], error: "it ended without a final result" }),
        undo: async () => ["src/a.ts"],
      }),
    }));
    expect(validate).toHaveBeenCalledTimes(1);
    expect(record.fix?.repair).toEqual({ changedFiles: [], error: "it ended without a final result" });
    expect(record.fix?.undone).toBe("validation failed after the fix and its repair: Tests failed");
    expect(record.fix?.changedFiles).toEqual(["src/a.ts"]);
  });

  it("undoes at once when the session cannot be resumed, and says so when the undo fails", async () => {
    const undone = await runQuickReviewStep(deps({
      ...one,
      validate: async () => failed("Tests failed"),
      fix: async () => ({ vendor: "claude", model: "m", changedFiles: ["src/a.ts"], answer, undo: async () => [] }),
    }));
    expect(undone.record.fix?.undone).toBe("validation failed after the fix: Tests failed");
    expect(undone.record.fix?.repair).toBeUndefined();

    const stuck = await runQuickReviewStep(deps({
      ...one,
      validate: async () => { throw new Error("slot lost"); },
      fix: async () => ({
        vendor: "claude", model: "m", changedFiles: ["src/a.ts"], answer,
        undo: async () => { throw new Error("EACCES"); },
      }),
    }));
    expect(stuck.record.fix?.undone).toBeUndefined();
    expect(stuck.record.fix?.error).toMatch(/validation could not run: slot lost, and the fix could not be undone: EACCES$/);
    expect(stuck.record.findings[0]).toMatchObject({ outcome: "deferred" });
    expect(stuck.record.findings[0]!.reason).toMatch(/^the fix failed and could not be undone: /);
  });
});

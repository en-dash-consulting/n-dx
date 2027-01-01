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
import { formatHeldQuickFixRefusal, formatRunQuickReviewStatus, heldQuickFix } from "../../../../src/agent/analysis/quick-review.js";
import type { QuickReviewDiff } from "../../../../src/agent/analysis/quick-review.js";
import { chargeQuickReviewToRun } from "../../../../src/agent/lifecycle/cli-loop.js";
import type { RunQuickReviewRecord, RunRecord } from "../../../../src/schema/index.js";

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
    const saved: Array<[string, string]> = [];
    const { record } = await runQuickReviewStep(deps({
      reviews: 2,
      review: async (_prompt, reviewer) => (reviewer === 2 ? { text: "$ git diff\n(looping)" } : reply([])),
      saveReply: async (source, text) => {
        saved.push([source, text]);
        return `/p/.hench/reviews/run-1-quick-${source}.txt`;
      },
    }));
    expect(saved).toEqual([["reviewer-2","$ git diff\n(looping)"]]);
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

  it("names the files from before the run in the prompt and on the run", async () => {
    const prompts: string[] = [];
    const { record } = await runQuickReviewStep(deps({
      reviews: 1,
      collect: async () => ({ ...SCOPE, preRunFiles: ["src/mine.ts"] }),
      review: async (prompt) => { prompts.push(prompt); return reply([]); },
    }));
    expect(record.preRunFiles).toEqual(["src/mine.ts"]);
    expect(prompts[0]).toMatch(/may hold changes from before the run[\s\S]*- src\/mine\.ts/);
  });

  it.each([
    [[], "every changed file may hold changes from before the run, and quick reviewers are shown no contents of such files"],
    [["a.test.ts"], "every changed file is a test file or may hold changes from before the run, and quick reviewers are shown no contents of such files"],
  ])("does not run when only files from before the run changed (test files: %j)", async (testFiles, reason) => {
    const review = vi.fn();
    const { record } = await runQuickReviewStep(deps({
      review,
      collect: async () => ({ ...SCOPE, diff: "", files: [], testFiles, preRunFiles: ["src/mine.ts"] }),
    }));
    expect(review).not.toHaveBeenCalled();
    expect(record.notRun).toBe(reason);
    expect(record.preRunFiles).toEqual(["src/mine.ts"]);
  });

  it("counts a reply with a malformed finding as a failed reviewer and saves it", async () => {
    const saveReply = vi.fn(async () => "/p/reply.txt");
    const { record } = await runQuickReviewStep(deps({
      reviews: 2,
      review: async (_prompt, reviewer) =>
        (reviewer === 1 ? { text: '{"findings":["must fix incorrect result"]}' } : reply([])),
      saveReply,
    }));
    expect(record.usable).toBe(1);
    expect(record.findings).toEqual([]);
    expect(saveReply).toHaveBeenCalledWith("reviewer-1", '{"findings":["must fix incorrect result"]}');
    expect(record.failures).toEqual([
      expect.stringMatching(/^reviewer 1: .*an entry of findings was malformed.*; the reply is saved at \/p\/reply\.txt$/),
    ]);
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

  it("charges a failed call's tokens once, as it fails, beside those of one that succeeds", async () => {
    const run = { ...newRun(), tokenUsage: { input: 0, output: 0 } } as RunRecord;
    const charged: object[] = [];
    let release!: () => void;
    const failureCharged = new Promise<void>((resolve) => { release = resolve; });
    const { record, usage } = await runQuickReviewStep(deps({
      run,
      reviews: 2,
      review: async (_prompt, reviewer) => {
        if (reviewer === 1) {
          throw Object.assign(new Error("call timed out after 300ms"), {
            tokenUsage: { input: 70, output: 5, cacheReadInput: 30 },
          });
        }
        // Hangs unless the failure is charged while this call still runs.
        await failureCharged;
        return reply([]);
      },
      charge: (tokens) => {
        charged.push(tokens);
        chargeQuickReviewToRun(run, tokens, "claude-opus-5", "claude");
        release();
      },
    }));
    expect(charged).toEqual([{ input: 70, output: 5, cacheReadInput: 30 }, { input: 100, output: 10 }]);
    expect(usage).toEqual(charged);
    expect(record.spend).toEqual({ turns: 2, input: 170, output: 15, cacheCreationInput: 0, cacheReadInput: 30 });
    expect(run.tokenUsage).toMatchObject({ input: 170, output: 15, cacheReadInput: 30 });
    expect(run.turnTokenUsage).toHaveLength(2);
    expect(record.usable).toBe(1);
    expect(record.failures).toEqual(["reviewer 1: call timed out after 300ms"]);
  });

  it.each([
    ["no usage", {}],
    ["undefined usage", { tokenUsage: undefined }],
    ["a counter that is not a number", { tokenUsage: { input: "70", output: 5 } }],
    ["a missing counter", { tokenUsage: { input: 70 } }],
    ["a NaN counter", { tokenUsage: { input: NaN, output: 5 } }],
    ["a negative cache counter", { tokenUsage: { input: 70, output: 5, cacheReadInput: -1 } }],
  ])("charges nothing for a failed call whose error has %s", async (_label, carried) => {
    const charge = vi.fn();
    const { record, usage } = await runQuickReviewStep(deps({
      reviews: 1,
      charge,
      review: async () => { throw Object.assign(new Error("down"), carried); },
    }));
    expect(charge).not.toHaveBeenCalled();
    expect(usage).toEqual([]);
    expect(record.spend).toBeUndefined();
    expect(record.failures).toEqual(["reviewer 1: down"]);
  });

  it("writes the findings in full and records where",async () => {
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
      answer: answer({ n: 1, action: "fixed", reason: "guarded" }, { n: 2, action: "fixed", reason: "same", sameAs: 1 },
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
    expect(record.findings.map((f) => f.sameAs)).toEqual([undefined, undefined, "q1", undefined]);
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

  it("undoes the fix after a second failure, defers what it had fixed, keeps its skips dropped and records why", async () => {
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
    expect(undo).toHaveBeenCalledTimes(1);
    // The fix, its repair, and once more on the restored files.
    expect(validate).toHaveBeenCalledTimes(3);
    expect(record.fix?.undoneValidation).toBe("Tests failed: still broken");
    expect(formatRunQuickReviewStatus(record).join("\n")).toContain("⚠ Validation failed after the undo: Tests failed: still broken");
    expect(record.notRun).toBeUndefined();
    expect(record.fix?.undone).toBe("validation failed after the fix and its repair: Tests failed: still broken");
    expect(record.fix?.changedFiles).toEqual([]);
    expect(record.findings.map((f) => [f.outcome, f.reason])).toEqual([
      ["deferred", `the fix was undone: ${record.fix?.undone}`],
      ["dropped", "the fix session skipped it: s"],
    ]);
    // Validation never passed, so there was nothing to check.
    expect(record.fix?.checks).toBeUndefined();
  });

  it("does not validate again after a repair that changed nothing, and hands on the files the undo says to commit", async () => {
    const order: string[] = [];
    const validate = vi.fn(async () => { order.push("validate"); return failed("Tests failed"); });
    const { record } = await runQuickReviewStep(deps({
      ...one, validate,
      fix: async () => ({
        vendor: "codex", model: "m", changedFiles: ["src/a.ts"], answer,
        resume: async () => ({ vendor: "codex", model: "m", changedFiles: [], error: "it ended without a final result" }),
        undo: async () => { order.push("undo"); return ["src/a.ts"]; },
      }),
    }));
    expect(order).toEqual(["validate", "undo", "validate"]);
    expect(record.fix?.repair).toEqual({ after: "validation", changedFiles: [], error: "it ended without a final result" });
    expect(record.fix?.undone).toBe("validation failed after the fix and its repair: Tests failed");
    expect(record.fix?.changedFiles).toEqual(["src/a.ts"]);
  });

  it("undoes at once when the session cannot be resumed, and holds the fix when the undo fails", async () => {
    const undone = await runQuickReviewStep(deps({
      ...one,
      validate: async () => failed("Tests failed"),
      fix: async () => ({ vendor: "claude", model: "m", changedFiles: ["src/a.ts"], answer, undo: async () => [] }),
    }));
    expect(undone.record.fix?.undone).toBe("validation failed after the fix: Tests failed");
    expect(undone.record.fix?.repair).toBeUndefined();

    const unstage = vi.fn(async () => {});
    const stuck = await runQuickReviewStep(deps({
      ...one,
      validate: async () => { throw new Error("slot lost"); },
      fix: async () => ({
        vendor: "claude", model: "m", changedFiles: ["src/a.ts"], answer,
        unstage, savePatch: async () => "/p/undone.patch",
        undo: async () => { throw new Error("EACCES"); },
      }),
    }));
    expect(stuck.record.fix?.undone).toBeUndefined();
    expect(stuck.record.fix).toMatchObject({
      undonePatch: "/p/undone.patch",
      held: {
        reason: "could not be undone (EACCES): validation failed after the fix: validation could not run: slot lost",
        files: ["src/a.ts"],
      },
    });
    expect(unstage).toHaveBeenCalledTimes(1);
    expect(heldQuickFix({ quickReview: stuck.record })?.held.files).toEqual(["src/a.ts"]);
    expect(heldQuickFix({ quickReview: undone.record })).toBeUndefined();
    const status = formatRunQuickReviewStatus(stuck.record).join("\n");
    expect(status).toContain("so the task is not completed: it could not be undone (EACCES)");
    expect(status).toContain("Its changes are saved at /p/undone.patch");
    expect(stuck.record.findings[0]).toMatchObject({ outcome: "deferred" });
    expect(stuck.record.findings[0]!.reason).toMatch(/^the fix failed and could not be undone \(EACCES\): /);
    expect(stuck.standing).toBeUndefined();
  });

  it("holds a standing fix on request even when its changes cannot be saved", async () => {
    const undo = vi.fn(async () => [] as string[]);
    const unstage = vi.fn(async () => {});
    const { record, standing } = await runQuickReviewStep(deps({
      ...one,
      fix: async () => ({
        vendor: "claude", model: "m", changedFiles: ["src/a.ts"], answer, undo, unstage,
        contents: async () => "hash",
        savePatch: async () => { throw new Error("ENOSPC"); },
      }),
    }));
    await standing!.hold("was left as it is");
    expect(undo).not.toHaveBeenCalled();
    expect(unstage).toHaveBeenCalledTimes(1);
    expect(record.fix?.held).toEqual({ reason: "was left as it is", files: ["src/a.ts"] });
    expect(record.fix?.undonePatch).toBeUndefined();
    expect(record.findings[0]).toMatchObject({ outcome: "deferred", reason: "the fix was left as it is" });
  });

  it.each([
    ["could not be undone (EACCES): validation failed", undefined],
    ["was left as it is, because the run was stopped", undefined],
    ["was undone, but git shows a.log", "validation failed"],
  ])("says where to look for a held fix only when it was not undone: it %s", (reason, undone) => {
    const files = undone ? [] : ["a.ts"];
    const record = {
      model: "m", reviews: 1, usable: 1, findings: [],
      fix: { vendor: "codex", model: "m", findings: [], changedFiles: files, held: { reason, files }, undone },
    } as unknown as RunQuickReviewRecord;
    const summary = formatRunQuickReviewStatus(record).join("\n");
    const refusal = formatHeldQuickFixRefusal(heldQuickFix({ quickReview: record })!);
    for (const text of [summary, refusal]) {
      expect(text).toContain(reason);
      expect(text.includes("Look for the fix in the last commit, the index and the working tree.")).toBe(!undone);
      expect(text).not.toMatch(/fix failed|not committed|in the tree/i);
    }
    expect(summary).toContain("the task is not completed");
    expect(refusal.includes("Put the ignore rules back")).toBe(Boolean(undone));
  });

  it.each([
    ["validation fails once the run was stopped", {}, 0, "validation passed with the fix"],
    ["the stop cuts its repair short", { inRepair: true }, 1, "its fix session finished"],
  ])("holds the fix, with no undo, when %s", async (_name, { inRepair = false }, repairs, missing) => {
    let stopped = !inRepair;
    const undo = vi.fn(async () => [] as string[]);
    const resume = vi.fn(async () => {
      stopped = true;
      return { vendor: "claude", model: "m", changedFiles: ["src/a.ts"], error: "it was stopped", unfinished: true };
    });
    const { record, standing } = await runQuickReviewStep(deps({
      ...one,
      stopped: () => stopped,
      validate: async () => failed("Tests did not run: interrupted"),
      fix: async () => ({
        vendor: "claude", model: "m", changedFiles: ["src/a.ts"], answer, undo, resume, savePatch: async () => "/p/undone.patch",
      }),
    }));
    expect(resume).toHaveBeenCalledTimes(repairs);
    expect(undo).not.toHaveBeenCalled();
    expect(standing).toBeUndefined();
    expect(record.fix).toMatchObject({
      held: { reason: `was left as it is, because the run was stopped before ${missing}`, files: ["src/a.ts"] },
      undonePatch: "/p/undone.patch",
    });
  });

  it("holds the fix without an undo when which files its repair changed cannot be told", async () => {
    const undo = vi.fn(async () => [] as string[]);
    const { record, standing } = await runQuickReviewStep(deps({
      ...one,
      validate: async () => failed("Tests failed"),
      fix: async () => ({
        vendor: "claude", model: "m", changedFiles: ["src/a.ts"], answer, undo,
        resume: async () => ({ vendor: "claude", model: "m", changedFiles: [], answer, unknown: "HEAD moved" }),
      }),
    }));
    expect(undo).not.toHaveBeenCalled();
    expect(standing).toBeUndefined();
    expect(record.fix?.held).toEqual({
      reason: "was left as it is, because which files it changed cannot be told (HEAD moved)",
      files: ["src/a.ts"],
    });
    expect(record.findings[0]).toMatchObject({ outcome: "deferred" });
  });

  it("names the first ten files an ignore rule no longer hides, and skips the validation", async () => {
    const validate = vi.fn(async () => ({ valid: true }));
    const { record } = await runQuickReviewStep(deps({
      ...one,
      validate,
      fix: async () => ({
        vendor: "claude", model: "m", changedFiles: [".gitignore"], answer, undo: async () => [],
        exposed: async () => Array.from({ length: 12 }, (_, i) => `${i}.log`),
      }),
    }));
    expect(record.fix?.undone).toContain("12 file(s): 0.log, 1.log, 2.log, 3.log, 4.log, 5.log, 6.log, 7.log, 8.log, 9.log and 2 more");
    // Only the run after the undo.
    expect(validate).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["with the output of a failed validation", false, [[], ["a.log"]], /Tests failed[\s\S]*1 file\(s\): a\.log/],
    ["when they show after the last check", true, [[], [], ["a.log"]], /1 file\(s\): a\.log/],
  ])("asks the one repair to hide ignored files again, %s", async (_label, valid, shown, asked) => {
    const resume = vi.fn(async (_message: string): Promise<QuickFixSessionResult> => ({
      vendor: "claude", model: "m", changedFiles: [".gitignore"], answer,
    }));
    const exposed = vi.fn(async () => shown.shift() ?? []);
    const { record } = await runQuickReviewStep(deps({
      ...one,
      validate: vi.fn(async () => ({ valid: true })).mockResolvedValueOnce(valid ? { valid } : failed("Tests failed") as never),
      fix: async () => ({ vendor: "claude", model: "m", changedFiles: ["src/a.ts"], answer, undo: async () => [], exposed, resume }),
    }));
    expect(resume).toHaveBeenCalledTimes(1);
    expect(resume.mock.calls[0]![0]).toMatch(asked);
    expect(record.fix?.undone).toBeUndefined();
    expect(record.fix?.repair?.after).toBe("validation");
  });

  it("settles the findings again from a repair's answer, and keeps what it leaves out or cannot say", async () => {
    const results = (...entries: object[]) => JSON.stringify({ results: entries });
    const settle = async (repairAnswer?: string) => {
      const validate = vi.fn().mockResolvedValueOnce(failed("Tests failed")).mockResolvedValue({ valid: true });
      const { record } = await runQuickReviewStep(deps({
        reviews: 1,
        review: async () => reply([finding("A", "must-fix"), finding("B", "should-fix")]),
        validate,
        fix: async () => ({
          vendor: "claude", model: "m", changedFiles: ["src/a.ts"],
          answer: results({ n: 1, action: "fixed", reason: "r1" }, { n: 2, action: "fixed", reason: "r2" }),
          resume: async () => ({ vendor: "claude", model: "m", changedFiles: ["src/a.ts"], answer: repairAnswer }),
        }),
      }));
      return record.findings.map((f) => [f.outcome, f.reason]);
    };
    expect(await settle(results({ n: 1, action: "skipped", reason: "it broke the tests, so I took it out" }))).toEqual([
      ["dropped", "the fix session skipped it: it broke the tests, so I took it out"],
      ["fixed", "r2"],
    ]);
    for (const unreadable of [undefined, "Done."]) {
      expect(await settle(unreadable)).toEqual([["fixed", "r1"], ["fixed", "r2"]]);
    }
  });

  it.each([true, false])("holds the fix when what its validation built cannot be told (validation passed: %s)", async (valid) => {
    const undo = vi.fn(async () => [] as string[]);
    const check = vi.fn(async () => reply([]));
    const { record, standing } = await runQuickReviewStep(deps({
      reviews: 1, review: async () => reply([finding("A", "must-fix")]), validate: async () => ({ valid }), check,
      fix: async () => ({
        vendor: "claude", model: "m", changedFiles: ["src/a.ts"], undo,
        answer: '{"results":[{"n":1,"action":"fixed","reason":"r"}]}',
        rebuilt: async () => { throw new Error("git status failed"); },
      }),
    }));
    expect(record.fix?.held).toEqual({
      reason: "was left as it is, because which files it changed cannot be told (git status failed)", files: ["src/a.ts"],
    });
    expect(record.findings[0]!.outcome).toBe("deferred");
    expect(standing).toBeUndefined();
    expect(undo).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
  });

  it("saves the diff before the undo writes anything, and holds the fix instead of undoing it when it cannot", async () => {
    const order: string[] = [];
    const run = (savePatch: () => Promise<string | undefined>) => runQuickReviewStep(deps({
      ...one,
      validate: async () => failed("Tests failed"),
      fix: async () => ({
        vendor: "claude", model: "m", changedFiles: ["src/a.ts"], answer,
        savePatch, undo: async () => { order.push("undo"); return []; },
      }),
    }));
    const saved = await run(async () => { order.push("save"); return "/p/.hench/reviews/run-1-quick-undone.patch"; });
    expect(order).toEqual(["save", "undo"]);
    expect(saved.record.fix?.undonePatch).toBe("/p/.hench/reviews/run-1-quick-undone.patch");
    expect(formatRunQuickReviewStatus(saved.record).join("\n")).toContain("saved at /p/.hench/reviews/run-1-quick-undone.patch");

    const lost = await run(async () => { throw new Error("ENOSPC"); });
    expect(order).toEqual(["save", "undo"]);
    expect(lost.record.fix?.undone).toBeUndefined();
    expect(lost.record.fix?.undonePatch).toBeUndefined();
    expect(lost.record.fix?.held).toEqual({
      reason: "was not undone, because its changes could not be saved first (ENOSPC): validation failed after the fix: Tests failed",
      files: ["src/a.ts"],
    });
  });

  it("hands back a fix that stands, and undoing it later defers its findings and rewrites the report without saving the run", async () => {
    const save = vi.fn(async () => {});
    const reports: string[][] = [];
    const undo = vi.fn(async () => [] as string[]);
    const { record, standing } = await runQuickReviewStep(deps({
      ...one, save,
      validate: async () => ({ valid: true }),
      writeReport: async (findings) => { reports.push(findings.map((f) => f.outcome)); return "p"; },
      fix: async () => ({ vendor: "claude", model: "m", changedFiles: ["src/a.ts"], answer, undo, contents: async () => "hash" }),
    }));
    expect(undo).not.toHaveBeenCalled();
    save.mockClear();

    expect(await standing!.undo("the full test gate failed with the fix: web")).toBe(true);
    expect(record.fix).toMatchObject({ undone: "the full test gate failed with the fix: web", changedFiles: [] });
    expect(reports).toEqual([["fixed"], ["deferred"]]);
    expect(save).not.toHaveBeenCalled();
    expect(record).not.toHaveProperty("stage");
  });
});

describe("runQuickReviewStep: checking the fix", () => {
  const FIX_DIFF: QuickReviewDiff = {
    diff: "diff --git a/src/a.ts b/src/a.ts\n-export const a = 1;\n+export const a = 2;\n",
    files: ["src/a.ts"], testFiles: [], omittedFiles: [],
  };
  const answer = (...results: object[]) => JSON.stringify({ results });
  const fixed = answer({ n: 1, action: "fixed", reason: "guarded" }, { n: 2, action: "skipped", reason: "intended" });
  /** A step whose fix changes src/a.ts, with every part of the flow stubbed to succeed. */
  const flow = (over: Partial<QuickReviewStepDeps> = {}, session: Partial<QuickFixSessionResult> = {}) => {
    const spies = {
      validate: vi.fn(async (): Promise<{ valid: boolean; reason?: string }> => ({ valid: true })),
      check: vi.fn(async (_prompt: string) => reply([])),
      resume: vi.fn(async (_message: string): Promise<QuickFixSessionResult> => ({
        vendor: "claude", model: "m", changedFiles: ["src/a.ts"], answer: answer({ n: 1, action: "fixed", reason: "redone" }),
      })),
      undo: vi.fn(async () => [] as string[]),
    };
    const stepDeps = deps({
      reviews: 1,
      review: async () => reply([finding("A", "should-fix"), finding("B", "must-fix")]),
      validate: spies.validate,
      check: spies.check,
      fix: vi.fn(async () => ({
        vendor: "claude", model: "m", changedFiles: ["src/a.ts"], answer: fixed,
        diff: async () => FIX_DIFF, resume: spies.resume, undo: spies.undo, ...session,
      })),
      ...over,
    });
    return { spies, stepDeps };
  };
  const outcomes = (record: { findings: { id: string; outcome: string; reason: string }[] }) =>
    record.findings.map((f) => [f.id, f.outcome, f.reason]);

  it("shows the check the brief, the findings with what became of each and the fix's own diff, and records that it passed", async () => {
    const charge = vi.fn();
    const { spies, stepDeps } = flow({ charge });
    const { record } = await runQuickReviewStep(stepDeps);

    expect(spies.check).toHaveBeenCalledTimes(1);
    const message = spies.check.mock.calls[0]![0];
    expect(message).toContain("- a is 1");
    expect(message).toMatch(/1\. \[high\/should-fix\] A\n[\s\S]*Result: the fix session says it fixed it/);
    expect(message).toMatch(/2\. \[high\/must-fix\] B\n[\s\S]*Result: the fix session skipped it: intended/);
    expect(message).toContain("+export const a = 2;");
    // Not the task's own diff.
    expect(message).not.toContain("+export const a = 1;");
    expect(record.fix?.checks).toEqual([{ findings: [], passed: true }]);
    expect(spies.resume).not.toHaveBeenCalled();
    // One reviewer and one check, both charged to the step.
    expect(charge).toHaveBeenCalledTimes(2);
    expect(record.spend).toMatchObject({ turns: 2, input: 200, output: 20 });
  });

  it("defers a should-fix finding of the check, drops a lesser one, and starts no session", async () => {
    const { spies, stepDeps } = flow();
    spies.check.mockResolvedValue(reply([finding("C", "should-fix"), finding("D", "not-worth-fixing")]));
    const { record } = await runQuickReviewStep(stepDeps);

    expect(spies.resume).not.toHaveBeenCalled();
    expect(spies.check).toHaveBeenCalledTimes(1);
    expect(outcomes(record).slice(2)).toEqual([
      ["q3", "deferred", "the check of the fix reported it"],
      ["q4", "dropped", "the reviewer judged it not-worth-fixing"],
    ]);
    expect(record.findings[2]).toMatchObject({ check: 1 });
    expect(record.findings[2]!.reviewer).toBeUndefined();
    expect(record.fix?.checks).toEqual([{ findings: ["q3", "q4"], passed: true }]);
    expect(record.findings[0]).toMatchObject({ outcome: "fixed" });
  });

  it("sends a must-fix finding of the check to one repair and nothing else, then validates and checks again", async () => {
    const { spies, stepDeps } = flow();
    spies.check.mockResolvedValueOnce(reply([finding("C", "must-fix"), finding("D", "should-fix")]));
    const { record } = await runQuickReviewStep(stepDeps);

    expect(spies.resume).toHaveBeenCalledTimes(1);
    const message = spies.resume.mock.calls[0]![0];
    expect(message).toContain("1. [high/must-fix] C\n");
    expect(message).not.toMatch(/\] (A|B|D)\n|a is 1|export const/);
    expect(spies.validate).toHaveBeenCalledTimes(2);
    expect(spies.check).toHaveBeenCalledTimes(2);
    // The second check is told what the repair was asked to handle, too.
    expect(spies.check.mock.calls[1]![0]).toMatch(/3\. \[high\/must-fix\] C\n/);
    expect(spies.undo).not.toHaveBeenCalled();
    expect(record.fix).toMatchObject({
      repair: { after: "check", changedFiles: ["src/a.ts"] },
      checks: [{ findings: ["q3", "q4"], passed: false }, { findings: [], passed: true }],
    });
    expect(outcomes(record)).toEqual([
      ["q1", "fixed", "guarded"],
      ["q2", "dropped", "the fix session skipped it: intended"],
      ["q3", "fixed", "redone"],
      ["q4", "deferred", "the check of the fix reported it"],
    ]);
  });

  it("undoes the fix when the second check still finds a must-fix problem", async () => {
    const { spies, stepDeps } = flow();
    spies.check.mockResolvedValue(reply([finding("C", "must-fix")]));
    const { record } = await runQuickReviewStep(stepDeps);

    expect(stepDeps.fix).toHaveBeenCalledTimes(1);
    expect(spies.resume).toHaveBeenCalledTimes(1);
    expect(spies.check).toHaveBeenCalledTimes(2);
    expect(spies.undo).toHaveBeenCalledTimes(1);
    expect(record.fix?.undone).toBe("the check of the fix and its repair found 1 must-fix problem(s): C");
    expect(outcomes(record)).toEqual([
      ["q1", "deferred", `the fix was undone: ${record.fix?.undone}`],
      ["q2", "dropped", "the fix session skipped it: intended"],
      ["q3", "dropped", "it was about the fix, which was undone"],
      ["q4", "dropped", "it was about the fix, which was undone"],
    ]);
  });

  it("gives validation and the check one repair between them", async () => {
    // Validation takes the repair; the check's must-fix finding then undoes.
    const first = flow();
    first.spies.validate.mockResolvedValueOnce({ valid: false, reason: "Tests failed" });
    first.spies.check.mockResolvedValue(reply([finding("C", "must-fix")]));
    const taken = await runQuickReviewStep(first.stepDeps);
    expect(first.spies.resume).toHaveBeenCalledTimes(1);
    expect(first.spies.check).toHaveBeenCalledTimes(1);
    expect(taken.record.fix?.undone).toMatch(/^the check of the fix and its repair found 1 must-fix/);

    // The check takes it; a failed validation then undoes, with no second check.
    const second = flow();
    second.spies.validate.mockResolvedValueOnce({ valid: true }).mockResolvedValue({ valid: false, reason: "Tests failed" });
    second.spies.check.mockResolvedValue(reply([finding("C", "must-fix")]));
    const broke = await runQuickReviewStep(second.stepDeps);
    expect(second.spies.resume).toHaveBeenCalledTimes(1);
    expect(second.spies.check).toHaveBeenCalledTimes(1);
    expect(broke.record.fix?.undone).toBe("validation failed after the fix and its repair: Tests failed");
  });

  it("undoes at once when the check's repair changes nothing or the session cannot be resumed", async () => {
    const idle = flow();
    idle.spies.check.mockResolvedValue(reply([finding("C", "must-fix")]));
    idle.spies.resume.mockResolvedValue({ vendor: "claude", model: "m", changedFiles: [] });
    expect((await runQuickReviewStep(idle.stepDeps)).record.fix?.undone).toBeDefined();
    expect(idle.spies.check).toHaveBeenCalledTimes(1);

    const lost = flow({}, { resume: undefined });
    lost.spies.check.mockResolvedValue(reply([finding("C", "must-fix")]));
    expect((await runQuickReviewStep(lost.stepDeps)).record.fix?.undone)
      .toBe("the check of the fix found 1 must-fix problem(s): C");
  });

  it("keeps the fix and records why when the check cannot run", async () => {
    let calls = 0;
    const cases: Array<[Partial<QuickReviewStepDeps>, Partial<QuickFixSessionResult>, RegExp]> = [
      [{ check: async () => { throw new Error("claude exited with code 1"); } }, {}, /^claude exited with code 1$/],
      [{ check: async () => ({ text: "looks good" }), saveReply: async (source) => `/p/${source}.txt` }, {},
        /held no usable report.*; the reply is saved at \/p\/check-1\.txt$/],
      [{ check: async () => ({ text: '{"findings":["must fix"]}' }) }, {}, /an entry of findings was malformed/],
      // The first reviewers may start; the limit is reached before the check.
      [{ preflight: async () => (++calls > 1 ? "Run cost limit reached" : undefined) }, {}, /^Run cost limit reached$/],
      [{}, { diff: async () => { throw new Error("sub is a submodule"); } }, /^could not collect the fix's diff: sub is/],
      [{}, { diff: async () => ({ ...FIX_DIFF, diff: "", files: [], omittedFiles: ["src/a.ts"] }) }, /too long to show/],
    ];
    for (const [over, session, why] of cases) {
      const { spies, stepDeps } = flow(over, session);
      const { record } = await runQuickReviewStep(stepDeps);
      expect(record.fix?.checks).toHaveLength(1);
      expect(record.fix?.checks?.[0]?.notRun).toMatch(why);
      expect(record.fix?.checks?.[0]?.passed).toBeUndefined();
      expect(spies.undo).not.toHaveBeenCalled();
      expect(spies.resume).not.toHaveBeenCalled();
      expect(record.findings[0]).toMatchObject({ outcome: "fixed" });
      expect(record.fix?.changedFiles).toEqual(["src/a.ts"]);
    }
  });

  describe("a fix whose session did not finish", () => {
    const crashed = { answer: undefined, error: "claude exited with code 1", unfinished: true };
    const checkFails = async () => { throw new Error("usage limit reached"); };

    it("is undone, naming both failures, when its check cannot run", async () => {
      const { spies, stepDeps } = flow({ check: checkFails }, crashed);
      const { record, standing } = await runQuickReviewStep(stepDeps);
      expect(standing).toBeUndefined();
      expect(spies.undo).toHaveBeenCalledTimes(1);
      expect(spies.resume).not.toHaveBeenCalled();
      expect(record.fix?.undone).toBe(
        "the fix session did not finish (claude exited with code 1) and the check of the fix could not run (usage limit reached)");
      expect(record.findings[0]!.outcome).toBe("deferred");
    });

    it("is undone when it was the repair that did not finish", async () => {
      const { spies, stepDeps } = flow({
        check: vi.fn<(prompt: string) => Promise<QuickReviewReply>>(checkFails)
          .mockResolvedValueOnce(reply([finding("C", "must-fix")])),
      });
      spies.resume.mockResolvedValue({ vendor: "claude", model: "m", changedFiles: ["src/a.ts"], error: "it crashed", unfinished: true });
      const { record, standing } = await runQuickReviewStep(stepDeps);
      expect(standing).toBeUndefined();
      expect(record.fix?.undone).toMatch(/^the fix session did not finish \(it crashed\) and .*usage limit reached/);
    });

    it("stands when its check passed", async () => {
      const { spies, stepDeps } = flow({}, crashed);
      const { standing } = await runQuickReviewStep(stepDeps);
      expect(standing).toMatchObject({ finished: false, checked: true });
      expect(spies.undo).not.toHaveBeenCalled();
    });

    it("is held, not undone, when a stop kept the check from running", async () => {
      let stopped = false;
      const { spies, stepDeps } = flow({
        stopped: () => stopped,
        check: async () => { stopped = true; throw new Error("interrupted"); },
      }, crashed);
      const { record, standing } = await runQuickReviewStep(stepDeps);
      expect(standing).toBeUndefined();
      expect(spies.undo).not.toHaveBeenCalled();
      expect(record.fix?.held?.reason).toBe("was left as it is, because the run was stopped before its fix session finished");
    });
  });

  it("names the files left out of the check's diff to the check and on the record", async () => {
    const { spies, stepDeps } = flow({}, { diff: async () => ({ ...FIX_DIFF, omittedFiles: ["src/huge.ts"] }) });
    const { record } = await runQuickReviewStep(stepDeps);
    expect(spies.check.mock.calls[0]![0]).toMatch(/left out because the diff is too long[\s\S]*- src\/huge\.ts/);
    expect(record.fix?.checks).toEqual([{ findings: [], passed: true, omittedFiles: ["src/huge.ts"] }]);
  });

  it("does not call a finding fixed when the fix left every file as it was", async () => {
    const { spies, stepDeps } = flow({}, { diff: async () => ({ ...FIX_DIFF, diff: "", files: [] }) });
    const { record } = await runQuickReviewStep(stepDeps);
    expect(spies.check).not.toHaveBeenCalled();
    expect(record.findings[0]).toMatchObject({ outcome: "deferred", reason: expect.stringMatching(/left every file as it was/) });
  });

  it("saves the run at each change of stage and leaves none when the step ends", async () => {
    const run = newRun();
    const saved: Array<string | undefined> = [];
    const { spies, stepDeps } = flow({ run, save: async () => { saved.push(run.quickReview?.stage); } });
    spies.check.mockResolvedValueOnce(reply([finding("C", "must-fix")]));
    await runQuickReviewStep(stepDeps);
    expect(saved).toEqual([
      "reviewing", "fixing", "testing", "checking", "fixing", "testing", "checking", undefined,
    ]);
    expect(run.quickReview).not.toHaveProperty("stage");
  });

  it("clears the stage when the step throws, and goes on when the run cannot be saved", async () => {
    const run = newRun();
    await expect(runQuickReviewStep(deps({
      run, reviews: 1, charge: () => {}, price: () => { throw new Error("no price"); },
    }))).rejects.toThrow("no price");
    expect(run.quickReview).not.toHaveProperty("stage");

    const { record } = await runQuickReviewStep(flow({ save: async () => { throw new Error("EROFS"); } }).stepDeps);
    expect(record.fix?.checks?.[0]?.passed).toBe(true);
  });
});

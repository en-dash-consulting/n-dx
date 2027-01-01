import { describe, it, expect, vi } from "vitest";

/**
 * The quick review step's sequencing alone, with the model calls and the diff
 * stubbed: how many reviewers start and when, what each is given, and what
 * the step leaves on the run when reviewers fail.
 */

import { runQuickReviewStep } from "../../../../src/agent/lifecycle/quick-review-step.js";
import type { QuickReviewReply, QuickReviewStepDeps } from "../../../../src/agent/lifecycle/quick-review-step.js";
import type { QuickReviewDiff } from "../../../../src/agent/analysis/quick-review.js";
import { chargeQuickReviewToRun } from "../../../../src/agent/lifecycle/cli-loop.js";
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
    expect(saveReply).toHaveBeenCalledWith(1, '{"findings":["must fix incorrect result"]}');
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

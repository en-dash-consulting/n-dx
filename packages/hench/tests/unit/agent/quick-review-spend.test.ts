/**
 * The quick reviewers' spend reaches the run twice over: per turn and in
 * total on the record, where `ndx usage` prices it at the review model, and
 * into the spend gate's view of the run, so a cost limit the reviewers pass
 * stops the next call.
 */

import { describe, it, expect } from "vitest";
import { chargeQuickReviewToRun, currentRunSpendUsd, heartbeatTokenUsage } from "../../../src/agent/lifecycle/cli-loop.js";
import { createSpendGate, priceRunUsd } from "../../../src/agent/lifecycle/spend-cap.js";
import type { RunQuickReviewRecord, RunRecord } from "../../../src/schema/index.js";

const EXECUTOR_MODEL = "claude-sonnet-4-6";
const REVIEW_MODEL = "claude-opus-5";

const run = (over: Partial<RunRecord> = {}): RunRecord => ({
  id: "run-q",
  taskId: "task-1",
  taskTitle: "t",
  startedAt: "2026-12-30T00:00:00.000Z",
  status: "completed",
  turns: 2,
  tokenUsage: { input: 4000, output: 1000 },
  turnTokenUsage: [
    { turn: 1, input: 2000, output: 400, vendor: "claude", model: EXECUTOR_MODEL },
    { turn: 2, input: 2000, output: 600, vendor: "claude", model: EXECUTOR_MODEL },
  ],
  toolCalls: [],
  model: EXECUTOR_MODEL,
  ...over,
});

describe("chargeQuickReviewToRun", () => {
  it("adds each call as one turn on the review model, after the executor's, and to the total", () => {
    const r = run();
    chargeQuickReviewToRun(r, { input: 9000, output: 700, cacheReadInput: 100 }, REVIEW_MODEL, "claude");
    chargeQuickReviewToRun(r, { input: 8000, output: 500 }, REVIEW_MODEL, "claude");

    expect(r.turnTokenUsage!.slice(2)).toEqual([
      { turn: 3, input: 9000, output: 700, cacheReadInput: 100, vendor: "claude", model: REVIEW_MODEL },
      { turn: 4, input: 8000, output: 500, vendor: "claude", model: REVIEW_MODEL },
    ]);
    expect(r.tokenUsage).toMatchObject({ input: 21000, output: 2200, cacheReadInput: 100 });
  });

  it("prices the quick reviewers at the review model, as ndx usage does from the turns", () => {
    const r = run();
    chargeQuickReviewToRun(r, { input: 9000, output: 700 }, REVIEW_MODEL, "claude");

    const quickTurns = r.turnTokenUsage!.filter((t) => t.model === REVIEW_MODEL);
    const atReviewPrice = priceRunUsd({ tokenUsage: { input: 9000, output: 700 }, model: REVIEW_MODEL });
    const atExecutorPrice = priceRunUsd({ tokenUsage: { input: 9000, output: 700 }, model: EXECUTOR_MODEL });
    expect(atReviewPrice).not.toBeCloseTo(atExecutorPrice, 6);
    expect(priceRunUsd({ tokenUsage: undefined, turnTokenUsage: quickTurns, model: EXECUTOR_MODEL }))
      .toBeCloseTo(atReviewPrice, 9);
  });
});

describe("heartbeatTokenUsage — what a heartbeat publishes as the run's total", () => {
  it("keeps the quick reviewers' and the fix session's charges beside the executor's progress", () => {
    const total = heartbeatTokenUsage(
      { input: 4000, output: 1000 },
      { input: 300, output: 30 },
      {
        quickReview: {
          model: REVIEW_MODEL, reviews: 3, usable: 3, findings: [],
          spend: { turns: 3, input: 900, output: 90, cacheCreationInput: 0, cacheReadInput: 10 },
          fix: {
            vendor: "claude", model: EXECUTOR_MODEL, findings: ["q1"], changedFiles: ["a.ts"],
            spend: { turns: 2, input: 700, output: 70, cacheCreationInput: 5, cacheReadInput: 0 },
          },
        },
      },
    );
    expect(total).toMatchObject({ input: 5900, output: 1190, cacheCreationInput: 5, cacheReadInput: 10 });
  });

  it("is the executor's progress alone when quick review was off", () => {
    expect(heartbeatTokenUsage({ input: 4000, output: 1000 }, { input: 300, output: 30 }, {}))
      .toMatchObject({ input: 4300, output: 1030 });
  });
});

describe("currentRunSpendUsd — the spend gate's view of the run", () => {
  const accumulated = { tokenUsage: { input: 4000, output: 1000 }, turnTokenUsage: [] };
  const quick = (spend: RunQuickReviewRecord["spend"]): RunQuickReviewRecord => ({
    model: REVIEW_MODEL, reviews: 3, usable: 3, findings: [], ...(spend ? { spend } : {}),
  });

  it("adds the quick reviewers' spend at the review model to the executor's", () => {
    const spend = { turns: 3, input: 60_000, output: 6_000, cacheCreationInput: 0, cacheReadInput: 0 };
    const executorOnly = currentRunSpendUsd({ accumulated, run: {}, model: EXECUTOR_MODEL, reviewModel: undefined });
    const withQuick = currentRunSpendUsd({
      accumulated, run: { quickReview: quick(spend) }, model: EXECUTOR_MODEL, reviewModel: undefined,
    });
    expect(withQuick - executorOnly).toBeCloseTo(priceRunUsd({ tokenUsage: spend, model: REVIEW_MODEL }), 9);
  });

  it("adds the fix session's spend at its own model", () => {
    const spend = { turns: 3, input: 60_000, output: 6_000, cacheCreationInput: 0, cacheReadInput: 0 };
    const fixSpend = { turns: 5, input: 90_000, output: 9_000, cacheCreationInput: 0, cacheReadInput: 0 };
    const reviewersOnly = currentRunSpendUsd({
      accumulated, run: { quickReview: quick(spend) }, model: EXECUTOR_MODEL, reviewModel: undefined,
    });
    const withFix = currentRunSpendUsd({
      accumulated,
      run: { quickReview: { ...quick(spend), fix: { vendor: "claude", model: EXECUTOR_MODEL, findings: ["q1"], changedFiles: [], spend: fixSpend } } },
      model: EXECUTOR_MODEL,
      reviewModel: undefined,
    });
    expect(withFix - reviewersOnly).toBeCloseTo(priceRunUsd({ tokenUsage: fixSpend, model: EXECUTOR_MODEL }), 9);
  });

  it("refuses the next call once the quick reviewers pass the run's cost limit", async () => {
    const spend = { turns: 3, input: 60_000, output: 6_000, cacheCreationInput: 0, cacheReadInput: 0 };
    const r: Pick<RunRecord, "quickReview"> = {};
    const runUsd = () => currentRunSpendUsd({ accumulated, run: r, model: EXECUTOR_MODEL, reviewModel: undefined });
    const executorOnly = runUsd();
    const quickUsd = priceRunUsd({ tokenUsage: spend, model: REVIEW_MODEL });
    // A limit the executor alone stays under and the quick reviewers pass.
    const gate = createSpendGate({
      limits: { maxCostUsdPerRun: executorOnly + quickUsd / 2 },
      henchDir: "/nonexistent",
      runId: "run-q",
      currentRunUsd: runUsd,
    })!;

    expect(await gate()).toBeUndefined();
    r.quickReview = quick(spend);
    expect(await gate()).toMatchObject({ cap: "maxCostUsdPerRun" });
  });
});

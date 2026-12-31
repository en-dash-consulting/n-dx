/**
 * The quick review step: several fresh reviewers read a validated diff at the
 * same time, and every finding they report gets an outcome.
 *
 * For now the step only reports: must-fix and should-fix findings are
 * deferred, the rest dropped. The fix, the re-validation and the check of the
 * fix come later.
 *
 * This module is only the sequencing. Making the model calls and collecting
 * the diff are `cli-loop.ts`'s business and arrive as callbacks, as in
 * `pair-review-rounds.ts`, so the step is testable without a CLI.
 *
 * A broken quick review never fails a task: whatever goes wrong is recorded on
 * `run.quickReview` and printed, and the task goes on.
 *
 * @module hench/agent/lifecycle/quick-review-step
 */

import { buildQuickReviewPrompt, formatQuickReviewFindings, readQuickReviewReply } from "../analysis/quick-review.js";
import type { QuickReviewDiff } from "../analysis/quick-review.js";
import type { RunQuickReviewFinding, RunQuickReviewRecord, RunRecord, TokenUsage } from "../../schema/index.js";
import { info, subsection } from "../../types/output.js";

/** One reviewer's reply. */
export interface QuickReviewReply {
  text: string;
  tokenUsage?: TokenUsage;
}

export interface QuickReviewStepDeps {
  run: RunRecord;
  /** `hench.quickReview.reviews`: reviewers started at once. */
  reviews: number;
  /** Model the reviewers run on, for the record. */
  model: string;
  taskTitle: string;
  /** The task's description and acceptance criteria. */
  taskBrief: string;
  /** The commit the diff is against, for the prompt's heading. */
  base?: string;
  /**
   * Why no reviewer may start (the run was interrupted, a cost limit is
   * reached), or undefined to go ahead. Checked once, before any reviewer.
   */
  preflight?: () => Promise<string | undefined>;
  /** What the reviewers are shown. A throw is recorded as the step not running. */
  collect: () => Promise<QuickReviewDiff>;
  /**
   * One reviewer's model call. Rejects when the call fails. Each call gets
   * the same prompt, and nothing about the other reviewers.
   */
  review: (prompt: string, reviewer: number) => Promise<QuickReviewReply>;
}

export interface QuickReviewStepResult {
  record: RunQuickReviewRecord;
  /** Token usage of each reviewer call that returned, for the run's accounting. */
  usage: TokenUsage[];
}

/**
 * Run the reviewers together and settle what they found. Records the result
 * on `run.quickReview` and prints it.
 */
export async function runQuickReviewStep(deps: QuickReviewStepDeps): Promise<QuickReviewStepResult> {
  const { run, reviews, model } = deps;
  subsection(`Quick review (${reviews} reviewer${reviews === 1 ? "" : "s"}, ${model || "the loaded model"})`);
  const record: RunQuickReviewRecord = { model, reviews, usable: 0, findings: [] };
  const usage: TokenUsage[] = [];
  const done = (): QuickReviewStepResult => {
    run.quickReview = record;
    for (const line of formatQuickReviewFindings(record)) info(line);
    return { record, usage };
  };

  const refused = await deps.preflight?.();
  if (refused) {
    record.notRun = refused;
    return done();
  }

  let scope: QuickReviewDiff;
  try {
    scope = await deps.collect();
  } catch (err) {
    record.notRun = `could not collect the diff: ${(err as Error).message}`;
    return done();
  }
  if (scope.omittedFiles.length > 0) record.omittedFiles = scope.omittedFiles;
  if (scope.files.length === 0 && scope.omittedFiles.length === 0) {
    record.notRun = scope.testFiles.length > 0
      ? "only test files changed, and quick reviewers are shown no test file contents"
      : "no change to review";
    return done();
  }

  const prompt = buildQuickReviewPrompt({
    taskTitle: deps.taskTitle,
    taskBrief: deps.taskBrief,
    base: deps.base,
    scope,
  });

  // Every call starts before any is awaited: the reviewers run at the same time.
  const calls = Array.from({ length: reviews }, (_, index) => deps.review(prompt, index + 1));
  const settled = await Promise.allSettled(calls);

  const failures: string[] = [];
  const findings: RunQuickReviewFinding[] = [];
  settled.forEach((outcome, index) => {
    const reviewer = index + 1;
    if (outcome.status === "rejected") {
      const reason = outcome.reason as { message?: unknown } | undefined;
      failures.push(`reviewer ${reviewer}: ${typeof reason?.message === "string" ? reason.message : String(outcome.reason)}`);
      return;
    }
    if (outcome.value.tokenUsage) usage.push(outcome.value.tokenUsage);
    const read = readQuickReviewReply(outcome.value.text, reviewer);
    if (!read) {
      failures.push(`reviewer ${reviewer}: the reply held no usable report (expected one JSON object with a findings array)`);
      return;
    }
    record.usable++;
    findings.push(...read);
  });
  record.findings = findings;
  if (failures.length > 0) record.failures = failures;
  if (record.usable === 0) record.notRun = `none of the ${reviews} reviewer(s) returned a usable report`;
  return done();
}

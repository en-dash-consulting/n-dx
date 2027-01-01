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

import {
  buildQuickReviewMessage,
  countQuickReviewers,
  describeUnusableReply,
  formatQuickReviewFindings,
  numberQuickFindings,
  readQuickReviewReply,
} from "../analysis/quick-review.js";
import type { QuickReviewDiff, UnnumberedQuickFinding } from "../analysis/quick-review.js";
import type {
  RunQuickReviewFinding,
  RunQuickReviewRecord,
  RunRecord,
  RunReviewSpend,
  TokenUsage,
} from "../../schema/index.js";
import { info, subsection, warn } from "../../types/output.js";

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
  /**
   * Charge one call's tokens to the run the moment it returns or fails, so the
   * cost limits see them before anything else is spent.
   */
  charge?: (usage: TokenUsage) => void;
  /** The step's spend in USD at the review model's price. */
  price?: (spend: RunReviewSpend) => number;
  /**
   * Write the findings in full (`.hench/reviews/<run-id>-quick.json`) and
   * return the path. A throw is printed; the findings stay on the run.
   */
  writeReport?: (findings: RunQuickReviewFinding[]) => Promise<string>;
  /**
   * Save the text of a reply that held no usable report and return the path,
   * which the failure line names. A throw is named in the failure line instead.
   */
  saveReply?: (reviewer: number, text: string) => Promise<string>;
  /** Clock for the step's duration. */
  now?: () => number;
}

export interface QuickReviewStepResult {
  record: RunQuickReviewRecord;
  /** Token usage of each reviewer call that reported any, failed ones included. */
  usage: TokenUsage[];
}

/**
 * Settle as `call` does, charging its tokens once: a reply's, or those the
 * error of a failed call carries (`ClaudeClientError.tokenUsage`).
 */
async function chargeWhenSettled(
  call: Promise<QuickReviewReply>,
  charge: (usage: TokenUsage) => void,
): Promise<QuickReviewReply> {
  let reply: QuickReviewReply;
  try {
    reply = await call;
  } catch (err) {
    const spent = (err as { tokenUsage?: unknown } | undefined)?.tokenUsage;
    if (isTokenUsage(spent)) charge(spent);
    throw err;
  }
  if (reply.tokenUsage) charge(reply.tokenUsage);
  return reply;
}

/** Whether an error's `tokenUsage` holds counters that can be charged. */
function isTokenUsage(value: unknown): value is TokenUsage {
  if (typeof value !== "object" || value === null) return false;
  const usage = value as Partial<Record<keyof TokenUsage, unknown>>;
  const isCount = (n: unknown): boolean => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  return isCount(usage.input) && isCount(usage.output)
    && [usage.cacheCreationInput, usage.cacheReadInput].every((n) => n === undefined || isCount(n));
}

/**
 * Run the reviewers together and settle what they found. Records the result
 * on `run.quickReview` and prints it.
 */
export async function runQuickReviewStep(deps: QuickReviewStepDeps): Promise<QuickReviewStepResult> {
  const { run, reviews, model } = deps;
  const now = deps.now ?? Date.now;
  const startedAt = now();
  subsection(`Quick review (${reviews} reviewer${reviews === 1 ? "" : "s"}, ${model || "the loaded model"})`);
  const record: RunQuickReviewRecord = { model, reviews, usable: 0, findings: [] };
  // On the run from the start, so the spend gate prices the reviewers' tokens
  // as they are charged.
  run.quickReview = record;
  const usage: TokenUsage[] = [];
  const done = async (): Promise<QuickReviewStepResult> => {
    if (record.findings.length > 0 && deps.writeReport) {
      try {
        record.reportPath = await deps.writeReport(record.findings);
      } catch (err) {
        warn(`Could not write the quick review report: ${(err as Error).message}. The findings are on the run record.`);
      }
    }
    if (record.spend && deps.price) record.costUsd = deps.price(record.spend);
    record.durationMs = Math.max(0, now() - startedAt);
    for (const line of formatQuickReviewFindings(record)) info(line);
    return { record, usage };
  };
  const chargeCall = (tokens: TokenUsage): void => {
    usage.push(tokens);
    const spend = record.spend ?? { turns: 0, input: 0, output: 0, cacheCreationInput: 0, cacheReadInput: 0 };
    record.spend = {
      turns: spend.turns + 1,
      input: spend.input + (tokens.input ?? 0),
      output: spend.output + (tokens.output ?? 0),
      cacheCreationInput: spend.cacheCreationInput + (tokens.cacheCreationInput ?? 0),
      cacheReadInput: spend.cacheReadInput + (tokens.cacheReadInput ?? 0),
    };
    deps.charge?.(tokens);
  };

  let refused: string | undefined;
  try {
    refused = await deps.preflight?.();
  } catch (err) {
    refused = `its pre-check failed: ${(err as Error).message}`;
  }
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
  const preRun = [...(scope.preRunFiles ?? []), ...(scope.unignored ?? [])];
  if (preRun.length > 0) record.preRunFiles = preRun;
  const unread = scope.unreadFiles ?? [];
  const failures: string[] = [];
  if (unread.length > 0) {
    failures.push(`git listed ${unread.length} changed file(s) whose diff could not be read: ${unread.join(", ")}`);
    record.failures = failures;
  }
  if (scope.files.length === 0 && scope.omittedFiles.length === 0) {
    record.notRun = unread.length > 0
      ? `git reported ${unread.length} changed file(s), but none could be read from its diff`
      : preRun.length > 0
        ? `every changed file ${scope.testFiles.length > 0 ? "is a test file or " : ""}may hold changes from before the run, ` +
          "and quick reviewers are shown no contents of such files"
        : scope.testFiles.length > 0
          ? "only test files changed, and quick reviewers are shown no test file contents"
          : "no change to review";
    return done();
  }

  const prompt = buildQuickReviewMessage({
    taskTitle: deps.taskTitle,
    taskBrief: deps.taskBrief,
    base: deps.base,
    scope,
  });

  // Every call starts before any is awaited: the reviewers run at the same time.
  // Each call is charged the moment it returns or fails.
  const calls = Array.from({ length: reviews }, (_, index) =>
    chargeWhenSettled(deps.review(prompt, index + 1), chargeCall));
  const settled = await Promise.allSettled(calls);

  const findings: UnnumberedQuickFinding[] = [];
  for (const [index, outcome] of settled.entries()) {
    const reviewer = index + 1;
    if (outcome.status === "rejected") {
      const reason = outcome.reason as { message?: unknown } | undefined;
      failures.push(`reviewer ${reviewer}: ${typeof reason?.message === "string" ? reason.message : String(outcome.reason)}`);
      continue;
    }
    const read = readQuickReviewReply(outcome.value.text, reviewer);
    if (!read) {
      failures.push(
        `reviewer ${reviewer}: ${describeUnusableReply(outcome.value.text)}` +
          await keepReply(deps, reviewer, outcome.value.text),
      );
      continue;
    }
    record.usable++;
    findings.push(...read);
  }
  record.findings = numberQuickFindings(findings);
  if (findings.length > 0) {
    const counts = countQuickReviewers(findings);
    record.reviewersByFile = counts.byFile;
    record.reviewersByTitle = counts.byTitle;
  }
  if (failures.length > 0) record.failures = failures;
  if (record.usable === 0) record.notRun = `none of the ${reviews} reviewer(s) returned a usable report`;
  return done();
}

/** Save an unusable reply, so its cause can be found; returns what to add to the failure line. */
async function keepReply(deps: QuickReviewStepDeps, reviewer: number, text: string): Promise<string> {
  if (!deps.saveReply) return "";
  try {
    return `; the reply is saved at ${await deps.saveReply(reviewer, text)}`;
  } catch (err) {
    return `; the reply could not be saved: ${(err as Error).message}`;
  }
}

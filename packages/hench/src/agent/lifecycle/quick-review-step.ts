/**
 * The quick review step: several fresh reviewers read a validated diff at the
 * same time, and every finding they report gets an outcome.
 *
 * Must-fix and should-fix findings, from every reviewer, numbered and not
 * merged, go to one fresh fix session, which settles each as fixed or skipped
 * with a reason. The rest are dropped. A finding the session's answer does not
 * vouch for stays deferred. The re-validation and the check of the fix come
 * later.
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
  buildQuickFixMessage,
  buildQuickReviewMessage,
  countQuickReviewers,
  formatQuickReviewFindings,
  isQuickFixable,
  numberQuickFindings,
  readQuickFixAnswer,
  readQuickReviewReply,
  settleQuickFix,
} from "../analysis/quick-review.js";
import type { QuickReviewDiff, UnnumberedQuickFinding } from "../analysis/quick-review.js";
import type {
  RunQuickFixRecord,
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

/** What one fix session did. */
export interface QuickFixSessionResult {
  vendor: string;
  model: string;
  /** Set when no session started; nothing was changed or spent. */
  notStarted?: string;
  /** Set when the session started but ended in an error. Its changes still count. */
  error?: string;
  /** The session's answer: the file it wrote, else its final message. */
  answer?: string;
  /** Where the answer was read from, when it was the file. */
  answerPath?: string;
  /** Files the session changed, outside hench's records and pre-run dirt. */
  changedFiles: string[];
  /** Pre-run dirty files it changed too: reported, never committed with the fix. */
  preRunDirtyFiles?: string[];
  /** Tokens the session spent, already charged to the run by the caller. */
  tokenUsage?: TokenUsage;
  /** Turns those tokens were spent over. */
  turns?: number;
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
   * Charge one returned call's tokens to the run, as it returns, so the cost
   * limits see it before anything else is spent.
   */
  charge?: (usage: TokenUsage) => void;
  /** Spend in USD at a model's price: the reviewers' at the review model, the fix's at its own. */
  price?: (spend: RunReviewSpend, model: string) => number;
  /**
   * Run one fresh fix session on the must-fix and should-fix findings. Gets
   * the message (the numbered findings, nothing else) and the findings in
   * that order. Absent means no fix session can run, and they stay deferred.
   * A throw is recorded as the session not starting.
   */
  fix?: (message: string, findings: readonly RunQuickReviewFinding[]) => Promise<QuickFixSessionResult>;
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
  /** Token usage of each reviewer call that returned, for the run's accounting. */
  usage: TokenUsage[];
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
    if (deps.price) {
      if (record.fix?.spend) record.fix.costUsd = deps.price(record.fix.spend, record.fix.model);
      if (record.spend || record.fix?.costUsd !== undefined) {
        record.costUsd = (record.spend ? deps.price(record.spend, model) : 0) + (record.fix?.costUsd ?? 0);
      }
    }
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
  const unread = scope.unreadFiles ?? [];
  const failures: string[] = [];
  if (unread.length > 0) {
    failures.push(`git listed ${unread.length} changed file(s) whose diff could not be read: ${unread.join(", ")}`);
    record.failures = failures;
  }
  if (scope.files.length === 0 && scope.omittedFiles.length === 0) {
    record.notRun = unread.length > 0
      ? `git reported ${unread.length} changed file(s), but none could be read from its diff`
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
  // Each call is charged the moment it returns.
  const calls = Array.from({ length: reviews }, (_, index) =>
    deps.review(prompt, index + 1).then((reply) => {
      if (reply.tokenUsage) chargeCall(reply.tokenUsage);
      return reply;
    }));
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
        `reviewer ${reviewer}: the reply held no usable report (expected one JSON object with a findings array)` +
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

  const fixable = record.findings.filter(isQuickFixable);
  if (fixable.length > 0 && deps.fix) await runFix(deps, record, fixable);
  return done();
}

/**
 * Hand the fixable findings to one fix session and settle each from what it
 * did. The findings' outcomes and `record.fix` are written in place.
 */
async function runFix(
  deps: QuickReviewStepDeps,
  record: RunQuickReviewRecord,
  given: RunQuickReviewFinding[],
): Promise<void> {
  subsection(`Quick review fix (${given.length} finding${given.length === 1 ? "" : "s"})`);
  let result: QuickFixSessionResult;
  try {
    result = await deps.fix!(buildQuickFixMessage(given), given);
  } catch (err) {
    result = { vendor: "", model: "", notStarted: (err as Error).message, changedFiles: [] };
  }
  const fix: RunQuickFixRecord = {
    vendor: result.vendor,
    model: result.model,
    findings: given.map((f) => f.id),
    changedFiles: result.changedFiles,
    ...(result.preRunDirtyFiles?.length ? { preRunDirtyFiles: result.preRunDirtyFiles } : {}),
    ...(result.answerPath ? { answerPath: result.answerPath } : {}),
  };
  // On the run before anything else is awaited, so the spend gate prices it.
  record.fix = fix;
  if (result.tokenUsage) {
    const t = result.tokenUsage;
    fix.spend = {
      turns: result.turns ?? 1,
      input: t.input ?? 0,
      output: t.output ?? 0,
      cacheCreationInput: t.cacheCreationInput ?? 0,
      cacheReadInput: t.cacheReadInput ?? 0,
    };
  }

  if (result.notStarted) {
    fix.notStarted = result.notStarted;
    for (const f of given) {
      f.outcome = "deferred";
      f.reason = `the fix session could not start: ${result.notStarted}`;
    }
    return;
  }

  const answer = result.answer === undefined ? null : readQuickFixAnswer(result.answer);
  const unreadable = answer !== null
    ? undefined
    : result.answer === undefined || !result.answer.trim()
      ? result.error ?? "it gave none"
      : "it held no JSON object with a results array";
  const problems: string[] = [];
  if (result.error) problems.push(result.error);
  if (answer === null && unreadable !== result.error) problems.push(`its answer could not be read: ${unreadable}`);
  if (problems.length > 0) fix.error = problems.join("; ");
  settleQuickFix({ given, answer, unreadable, changedFiles: result.changedFiles });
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

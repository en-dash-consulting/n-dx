/**
 * The quick review step: several fresh reviewers read a validated diff at the
 * same time, and every finding they report gets an outcome.
 *
 * Must-fix and should-fix findings, from every reviewer, numbered and not
 * merged, go to one fresh fix session, which settles each as fixed or skipped
 * with a reason. The rest are dropped. A finding the session's answer does not
 * vouch for stays deferred.
 *
 * A fix that changed a file is validated again, and once that passes one fresh
 * reviewer checks the fix's own diff. A failed validation, or a must-fix
 * finding of the check, goes back to the session as its one repair, after
 * which validation and the check run again. What still fails undoes the fix
 * and defers the findings it had fixed. So a step starts at most the
 * reviewers, two fix sessions and two checks. A fix that stands can still be
 * undone later, when the full test gate fails with it ({@link StandingQuickFix}).
 * A fix that cannot be undone, or whose files cannot be told, is held
 * (`fix.held`). So is an undone one that leaves git showing files it ignored.
 * A fix whose session did not finish is kept only when its check ran and passed.
 * A stopped run holds a failing fix instead of repairing or undoing it, and
 * one whose session the stop cut short whatever passes. `finalizeRun` decides
 * about a standing fix, from `finished`, `checked` and `laterChange`.
 *
 * This module is only the sequencing. Making the model calls and collecting
 * the diff are `cli-loop.ts`'s business and arrive as callbacks, as in
 * `pair-review-rounds.ts`, so the step is testable without a CLI.
 *
 * A broken quick review never fails a task: whatever goes wrong is recorded on
 * `run.quickReview` and printed, and the task goes on. The one exception is a
 * held fix, with which `finalizeRun` refuses to complete the task.
 *
 * @module hench/agent/lifecycle/quick-review-step
 */

import {
  buildQuickCheckMessage,
  buildQuickCheckRepairMessage,
  buildQuickFixMessage,
  buildQuickRepairMessage,
  buildQuickReviewMessage,
  countQuickReviewers,
  describeUnusableReply,
  formatExposedFiles,
  formatQuickReviewFindings,
  isQuickFixable,
  numberQuickFindings,
  readQuickFixAnswer,
  readQuickReviewReply,
  settleQuickFix,
} from "../analysis/quick-review.js";
import type { QuickReplySource, QuickReviewDiff, UnnumberedQuickFinding } from "../analysis/quick-review.js";
import type {
  QuickReviewStage,
  RunQuickCheckRecord,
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
  /** Set when the session started but did not finish its turn: it may have meant to write more. */
  unfinished?: boolean;
  /** The session's answer: its final message, whole. */
  answer?: string;
  /** Files the session changed, outside hench's records. */
  changedFiles: string[];
  /** Set when which files it changed cannot be told: why. The fix is then held. */
  unknown?: string;
  /** Tokens the session spent, already charged to the run by the caller. */
  tokenUsage?: TokenUsage;
  /** Turns those tokens were spent over. */
  turns?: number;
  /**
   * Resume this session with `message` (the repair). Absent when it cannot be
   * resumed. Resolves to what the resumed session did, on its own.
   */
  resume?: (message: string) => Promise<QuickFixSessionResult>;
  /**
   * Files git tracks that something other than the session (validation, which
   * may build) changed since it ended. They are the fix's from then on: in its
   * diff, contents and undo. Rejects when they cannot be told.
   */
  rebuilt?: () => Promise<string[]>;
  /** This session's own diff, its resume included: from before it started to the tree now. */
  diff?: () => Promise<QuickReviewDiff>;
  /** A hash of what the files this session and its resume touched hold now. */
  contents?: () => Promise<string>;
  /**
   * Files git ignored before this session that are visible to it now. They are
   * nobody's change: never in `changedFiles`, the diff or an undo.
   */
  exposed?: () => Promise<string[]>;
  /**
   * Save the diff an undo would take out, as the files are on disk now.
   * Resolves to its path, or undefined when there is nothing to save.
   */
  savePatch?: () => Promise<string | undefined>;
  /**
   * Put back every file this session and its resume touched, and what they
   * staged, as they were before it started. Resolves to the files that now differ from HEAD and so
   * still have to be committed (HEAD moved under the session); otherwise none.
   */
  undo?: () => Promise<string[]>;
  /**
   * Put the index entries of every file this session and its resume touched or
   * staged back as they were before it started, whoever staged them since,
   * leaving the files as they are.
   */
  unstage?: () => Promise<void>;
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
   * reached), or undefined to go ahead. Checked before the first reviewers and
   * again before each check of the fix.
   */
  preflight?: () => Promise<string | undefined>;
  /** Whether the run was stopped. A fix that is not finished or fails is then held: no repair, no undo. */
  stopped?: () => boolean;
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
   * The task's validation, as the pair rounds run it. Run after a fix that
   * changed a file; a failure gets one repair, then the fix is undone. Run
   * once more after an undo, so files it builds are built from the task's work.
   */
  validate?: () => Promise<{ valid: boolean; reason?: string }>;
  /**
   * The check's model call: a reviewer's, with the check's instructions.
   * Rejects when the call fails, which leaves the fix unchecked.
   */
  check?: (prompt: string) => Promise<QuickReviewReply>;
  /** Save the run record, at each change of stage and when the step ends. A throw is printed. */
  save?: () => Promise<void>;
  /**
   * Write the findings in full (`.hench/reviews/<run-id>-quick.json`) and
   * return the path. A throw is printed; the findings stay on the run.
   */
  writeReport?: (findings: RunQuickReviewFinding[]) => Promise<string>;
  /**
   * Save the text of a reply that held no usable report and return the path,
   * which the failure line names. A throw is named in the failure line instead.
   */
  saveReply?: (source: QuickReplySource, text: string) => Promise<string>;
  /** Clock for the step's duration. */
  now?: () => number;
}

export interface QuickReviewStepResult {
  record: RunQuickReviewRecord;
  /** Token usage of each reviewer and check call that reported any, failed ones included. */
  usage: TokenUsage[];
  /** The fix, when it changed files and they are still in the tree. */
  standing?: StandingQuickFix;
}

/** A fix the step left in the tree, which a later failure can still undo or hold. */
export interface StandingQuickFix {
  /** Whether the fix session, and its repair if it had one, finished its turn. */
  finished: boolean;
  /** Whether the last check of the fix ran and passed; validation had passed before it. */
  checked: boolean;
  /**
   * Set by the caller when the fix cannot be told from a later change to its
   * files: why, completing "... and". It is then never undone.
   */
  laterChange?: string;
  /** A hash of its files' contents, to tell whether a later step changed one. */
  contents: () => Promise<string>;
  /** Undo it as the step would, recording `why`. Resolves to false when it is held. */
  undo: (why: string) => Promise<boolean>;
  /** Leave it as it is for a person, its changes saved when that works. `reason` completes "the fix …". */
  hold: (reason: string) => Promise<void>;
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
  const record: RunQuickReviewRecord = { model: deps.model, reviews: deps.reviews, usable: 0, findings: [] };
  // On the run from the start, so the spend gate prices the reviewers' tokens
  // as they are charged.
  deps.run.quickReview = record;
  try {
    return await runStages(deps, record);
  } finally {
    // However the step ended, it is not doing anything any more.
    delete record.stage;
    await saveRecord(deps);
  }
}

/** Save the run, or say why not: a screen that lags never stops the step. */
async function saveRecord(deps: QuickReviewStepDeps): Promise<void> {
  try {
    await deps.save?.();
  } catch (err) {
    warn(`Could not save the run during the quick review: ${(err as Error).message}`);
  }
}

/** What the parts of one step share. */
interface StepContext {
  deps: QuickReviewStepDeps;
  record: RunQuickReviewRecord;
  /** Name what the step does next on the saved record. */
  enter: (stage: QuickReviewStage) => Promise<void>;
  /** Add one returned call to the step's spend, and to the run. */
  chargeCall: (tokens: TokenUsage) => void;
}

/** Write the findings in full, when there are any and somewhere to write them. */
async function writeFindings(deps: QuickReviewStepDeps, record: RunQuickReviewRecord): Promise<void> {
  if (record.findings.length === 0 || !deps.writeReport) return;
  try {
    record.reportPath = await deps.writeReport(record.findings);
  } catch (err) {
    warn(`Could not write the quick review report: ${(err as Error).message}. The findings are on the run record.`);
  }
}

async function runStages(deps: QuickReviewStepDeps, record: RunQuickReviewRecord): Promise<QuickReviewStepResult> {
  const { reviews, model } = deps;
  const now = deps.now ?? Date.now;
  const startedAt = now();
  subsection(`Quick review (${reviews} reviewer${reviews === 1 ? "" : "s"}, ${model || "the loaded model"})`);
  const usage: TokenUsage[] = [];
  const done = async (standing?: StandingQuickFix): Promise<QuickReviewStepResult> => {
    await writeFindings(deps, record);
    if (deps.price) {
      if (record.fix?.spend) record.fix.costUsd = deps.price(record.fix.spend, record.fix.model);
      if (record.spend || record.fix?.costUsd !== undefined) {
        record.costUsd = (record.spend ? deps.price(record.spend, model) : 0) + (record.fix?.costUsd ?? 0);
      }
    }
    record.durationMs = Math.max(0, now() - startedAt);
    for (const line of formatQuickReviewFindings(record)) info(line);
    return { record, usage, ...(standing ? { standing } : {}) };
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

  const step: StepContext = {
    deps,
    record,
    enter: async (stage) => {
      record.stage = stage;
      await saveRecord(deps);
    },
    chargeCall,
  };

  await step.enter("reviewing");
  const refused = await refusal(deps);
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
          await keepReply(deps, `reviewer-${reviewer}`, outcome.value.text),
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
  return done(fixable.length > 0 && deps.fix ? await runFix(step, fixable) : undefined);
}

/** Why no model call may start now, or undefined to go ahead. */
async function refusal(deps: QuickReviewStepDeps): Promise<string | undefined> {
  try {
    return await deps.preflight?.();
  } catch (err) {
    return `its pre-check failed: ${(err as Error).message}`;
  }
}

/**
 * Hand the fixable findings to one fix session and settle each from what it
 * did. The findings' outcomes and `record.fix` are written in place.
 *
 * @returns the fix, when it is in the tree and can still be undone.
 */
async function runFix(step: StepContext, given: RunQuickReviewFinding[]): Promise<StandingQuickFix | undefined> {
  const { deps, record } = step;
  await step.enter("fixing");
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
  };
  // On the run before anything else is awaited, so the spend gate prices it.
  record.fix = fix;
  addFixSpend(fix, result);

  if (result.notStarted) {
    fix.notStarted = result.notStarted;
    for (const f of given) {
      f.outcome = "deferred";
      f.reason = `the fix session could not start: ${result.notStarted}`;
    }
    return undefined;
  }

  const unreadable = settleFromAnswer(given, result);
  const problems: string[] = [];
  if (result.error) problems.push(result.error);
  if (unreadable !== undefined && unreadable !== result.error) problems.push(`its answer could not be read: ${unreadable}`);
  if (problems.length > 0) fix.error = problems.join("; ");
  if (result.unknown) {
    await holdUnknownFix(step, fix, result, result.unknown);
    return undefined;
  }
  if (result.changedFiles.length === 0 && (await exposureFailure(result)) === undefined) return undefined;
  if (result.unfinished && deps.stopped?.()) {
    await holdStopped(step, fix, result, "its fix session finished");
    return undefined;
  }
  if (deps.validate && !(await testFix(step, deps.validate, fix, given, result))) return undefined;
  const checked = fix.checks?.at(-1)?.passed === true;
  if (result.unfinished && !checked) {
    // It may be half written, and validation alone cannot tell.
    if (deps.stopped?.()) await holdStopped(step, fix, result, "its fix session finished");
    else await undoFix(step, fix, result, describeUnfinished(fix, result));
    return undefined;
  }
  return {
    finished: !result.unfinished,
    checked,
    contents: result.contents ?? (async () => { throw new Error("the fix's files cannot be read"); }),
    undo: async (why) => {
      // The step is over: no stage is named, and the caller is finalizing the
      // run, so it is not saved. The report is what `hench review pending` reads.
      await undoFix({ ...step, enter: async () => {} }, fix, result, why);
      await writeFindings(deps, record);
      return fix.held === undefined;
    },
    hold: async (reason) => {
      await saveAndHold(step, fix, result, reason);
      await writeFindings(deps, record);
    },
  };
}

/** Why a fix whose session did not finish, and which no check passed, is undone: both failures. */
function describeUnfinished(fix: RunQuickFixRecord, result: QuickFixSessionResult): string {
  const session = [result.error, fix.repair?.error].filter(Boolean).join("; ") || "no reason given";
  const check = fix.checks?.at(-1)?.notRun ?? "nothing ran it";
  return `the fix session did not finish (${clip(session)}) and the check of the fix could not run (${clip(check)})`;
}

/** Settle the findings a session was given from its answer. Returns why the answer could not be read, if so. */
function settleFromAnswer(given: readonly RunQuickReviewFinding[], result: QuickFixSessionResult): string | undefined {
  const answer = result.answer === undefined ? null : readQuickFixAnswer(result.answer);
  const unreadable = answer !== null
    ? undefined
    : result.answer === undefined || !result.answer.trim()
      ? result.error ?? "it gave none"
      : "it held no JSON object with a results array";
  settleQuickFix({ given, answer, unreadable, changedFiles: result.changedFiles });
  return unreadable;
}

/**
 * Settle the original findings again from the answer to a repair after a
 * failed validation: the repair may have taken a fix back out. One the answer
 * leaves out keeps its outcome, and so do all when it cannot be read. Which
 * findings repeat stays as the first answer said.
 */
function resettleAfterRepair(given: readonly RunQuickReviewFinding[], fix: RunQuickFixRecord, repair: QuickFixSessionResult): void {
  const answer = readQuickFixAnswer(repair.answer ?? "");
  if (answer) settleQuickFix({ given, answer, changedFiles: fix.changedFiles, resettle: true });
}

/** Add a session's tokens to the fix's spend, as the step's cost counts them. */
function addFixSpend(fix: RunQuickFixRecord, result: QuickFixSessionResult): void {
  if (!result.tokenUsage) return;
  const t = result.tokenUsage;
  const s = fix.spend ?? { turns: 0, input: 0, output: 0, cacheCreationInput: 0, cacheReadInput: 0 };
  fix.spend = {
    turns: s.turns + (result.turns ?? 1),
    input: s.input + (t.input ?? 0),
    output: s.output + (t.output ?? 0),
    cacheCreationInput: s.cacheCreationInput + (t.cacheCreationInput ?? 0),
    cacheReadInput: s.cacheReadInput + (t.cacheReadInput ?? 0),
  };
}

/**
 * Why the fix fails for files git ignored before it and shows now, whatever
 * made them visible, or undefined. The task's commit would take them in.
 */
async function exposureFailure(session: QuickFixSessionResult): Promise<string | undefined> {
  try {
    const files = (await session.exposed?.()) ?? [];
    return files.length === 0
      ? undefined
      : `git ignored these files before the fix and shows them now, ${formatExposedFiles(files)}. ` +
        "Put back the ignore rules that hid them, or a file you moved, and leave their contents as they are.";
  } catch (err) {
    return `could not tell whether the fix made ignored files visible to git: ${(err as Error).message}`;
  }
}

/** Why validation failed, or undefined when it passed. A throw is a failure. */
async function validationFailure(validate: NonNullable<QuickReviewStepDeps["validate"]>): Promise<string | undefined> {
  try {
    const result = await validate();
    return result.valid ? undefined : result.reason ?? "validation failed and gave no reason";
  } catch (err) {
    return `validation could not run: ${(err as Error).message}`;
  }
}

/**
 * Validate the fix, then have it checked. Git showing files it ignored before
 * the fix is a failed validation, asked before validation, after it (it may
 * write an ignore file) and before the fix is accepted. The first failure of
 * either goes back to the fix session, which gets one repair for both; then
 * validation and the check run again. What still fails undoes the fix. Once
 * the run was stopped there is no repair and no undo: a failure may be the
 * stop's own, and the fix is held. A tracked file validation built from the
 * fix is the fix's too.
 *
 * @returns whether the fix stands.
 */
async function testFix(
  step: StepContext,
  validate: NonNullable<QuickReviewStepDeps["validate"]>,
  fix: RunQuickFixRecord,
  given: readonly RunQuickReviewFinding[],
  session: QuickFixSessionResult,
): Promise<boolean> {
  // Grows by the check's must-fix findings once a repair was asked to handle them.
  const asked = [...given];
  // At most twice round: the second time `fix.repair` is set, and a failure undoes.
  for (;;) {
    await step.enter("testing");
    let failure = await exposureFailure(session);
    if (failure === undefined) {
      failure = await validationFailure(validate);
      // Passed or failed, it may have built a tracked file from the fix.
      try {
        addChangedFiles(fix, (await session.rebuilt?.()) ?? []);
      } catch (err) {
        await holdUnknownFix(step, fix, session, (err as Error).message);
        return false;
      }
      // Both failures together: there is one repair for them.
      const exposed = await exposureFailure(session);
      if (exposed !== undefined) failure = failure === undefined ? exposed : `${failure}\n\n${exposed}`;
    }
    let mustFix: RunQuickReviewFinding[] = [];
    if (failure === undefined) {
      mustFix = await checkFix(step, fix, asked, session);
      if (mustFix.length === 0) {
        failure = await exposureFailure(session);
        if (failure === undefined) return true;
      }
    }
    warn(failure === undefined
      ? `The check of the quick review fix found ${mustFix.length} must-fix problem(s)`
      : `Validation failed after the quick review fix: ${failure}`);

    const stopped = (): boolean => step.deps.stopped?.() === true;
    const unpassed = failure === undefined ? "the check of the fix passed" : "validation passed with the fix";
    if (stopped()) {
      await holdStopped(step, fix, session, unpassed);
      return false;
    }

    let repaired = false;
    if (!fix.repair && session.resume) {
      const repair = failure === undefined
        ? await repairFix(step, fix, session.resume, "check", buildQuickCheckRepairMessage(mustFix))
        : await repairFix(step, fix, session.resume, "validation", buildQuickRepairMessage(failure));
      if (mustFix.length > 0) {
        settleFromAnswer(mustFix, repair);
        asked.push(...mustFix);
      }
      if (repair.unknown) {
        await holdUnknownFix(step, fix, session, repair.unknown);
        return false;
      }
      if (repair.unfinished) session.unfinished = true;
      repaired = repair.changedFiles.length > 0;
      if (stopped() && (repair.unfinished || !repaired)) {
        await holdStopped(step, fix, session, repair.unfinished ? "its fix session finished" : unpassed);
        return false;
      }
      if (repaired && failure !== undefined) resettleAfterRepair(given, fix, repair);
    }
    // A repair that changed nothing leaves the same failure standing.
    if (repaired) continue;

    const after = fix.repair ? " and its repair" : "";
    await undoFix(step, fix, session, failure === undefined
      ? `the check of the fix${after} found ${mustFix.length} must-fix problem(s): ${clip(mustFix.map((f) => f.title).join("; "))}`
      : `validation failed after the fix${after}: ${clip(failure)}`);
    return false;
  }
}

/** Resume the fix session for its one repair and record what it did. */
async function repairFix(
  step: StepContext,
  fix: RunQuickFixRecord,
  resume: NonNullable<QuickFixSessionResult["resume"]>,
  after: "validation" | "check",
  message: string,
): Promise<QuickFixSessionResult> {
  await step.enter("fixing");
  subsection("Quick review fix: repair");
  let repair: QuickFixSessionResult;
  try {
    repair = await resume(message);
  } catch (err) {
    repair = { vendor: fix.vendor, model: fix.model, notStarted: (err as Error).message, changedFiles: [] };
  }
  addFixSpend(fix, repair);
  const problem = repair.notStarted ?? repair.error;
  fix.repair = { after, changedFiles: repair.changedFiles, ...(problem ? { error: problem } : {}) };
  addChangedFiles(fix, repair.changedFiles);
  return repair;
}

function addChangedFiles(fix: RunQuickFixRecord, paths: readonly string[]): void {
  fix.changedFiles = [...new Set([...fix.changedFiles, ...paths])];
}

/**
 * Have one fresh reviewer check the fix's own diff against the findings it was
 * asked to handle. What it reports joins the record's findings: should-fix
 * ones deferred, lesser ones dropped. A check that cannot run is recorded and
 * leaves a finished fix in place, because validation passed.
 *
 * @returns the must-fix findings: none means the fix stands.
 */
async function checkFix(
  step: StepContext,
  fix: RunQuickFixRecord,
  asked: readonly RunQuickReviewFinding[],
  session: QuickFixSessionResult,
): Promise<RunQuickReviewFinding[]> {
  const { deps, record } = step;
  const check: RunQuickCheckRecord = { findings: [] };
  fix.checks = [...(fix.checks ?? []), check];
  const number = fix.checks.length;
  const notRun = (why: string): RunQuickReviewFinding[] => {
    check.notRun = why;
    return [];
  };
  await step.enter("checking");
  subsection("Quick review: check of the fix");

  const refused = await refusal(deps);
  if (refused) return notRun(refused);
  if (!deps.check) return notRun("no reviewer can run it");
  if (!session.diff) return notRun("its own diff is not available");

  let scope: QuickReviewDiff;
  try {
    scope = await session.diff();
  } catch (err) {
    return notRun(`could not collect the fix's diff: ${(err as Error).message}`);
  }
  if (scope.omittedFiles.length > 0) check.omittedFiles = scope.omittedFiles;
  if (scope.files.length === 0) {
    if (scope.omittedFiles.length > 0) return notRun("its diff is too long to show a reviewer");
    // A repair can take the fix back out; nothing is fixed then.
    for (const f of asked) {
      if (f.outcome !== "fixed") continue;
      f.outcome = "deferred";
      f.reason = "the fix session said it fixed it, but left every file as it was before";
    }
    return notRun("it left every file as it was before");
  }

  let reply: QuickReviewReply;
  try {
    reply = await chargeWhenSettled(deps.check(buildQuickCheckMessage({
      taskTitle: deps.taskTitle, taskBrief: deps.taskBrief, findings: asked, scope,
    })), step.chargeCall);
  } catch (err) {
    return notRun((err as Error).message);
  }
  const read = readQuickReviewReply(reply.text);
  if (!read) {
    return notRun(describeUnusableReply(reply.text) + await keepReply(deps, `check-${number}`, reply.text));
  }

  const found = numberQuickFindings(read.map((f) => ({
    ...f,
    check: number,
    ...(isQuickFixable(f) ? { reason: "the check of the fix reported it" } : {}),
  })), record.findings.length);
  record.findings.push(...found);
  check.findings = found.map((f) => f.id);
  const mustFix = found.filter((f) => f.verdict === "must-fix");
  check.passed = mustFix.length === 0;
  return mustFix;
}

/**
 * Put back every file the fix touched, after saving what that takes out. The
 * findings it had fixed are deferred; one it skipped with a reason stays
 * dropped. What the check said about the fix goes with it. Validation then
 * runs once more, so a file it built from the fix is built again without it.
 * A fix that cannot be put back, or saved first, is held instead. One put back
 * is held too when git shows ignored files after that validation: the run
 * would commit them with the task's work.
 */
async function undoFix(step: StepContext, fix: RunQuickFixRecord, session: QuickFixSessionResult, why: string): Promise<void> {
  const undoFailed = await putBack(fix, session);
  if (undoFailed) await holdFix(fix, session, `${undoFailed}: ${why}`);
  else fix.undone = why;
  for (const f of step.record.findings) {
    if (f.check !== undefined && !undoFailed) {
      f.outcome = "dropped";
      f.reason = "it was about the fix, which was undone";
    } else if (f.outcome === "fixed") {
      f.outcome = "deferred";
      f.reason = undoFailed ? `the fix failed and ${undoFailed}: ${why}` : `the fix was undone: ${why}`;
    }
  }
  warn(undoFailed ? `Quick review fix failed and ${undoFailed}` : `Quick review fix undone: ${why}`);
  if (undoFailed || !step.deps.validate) return;
  await step.enter("testing");
  const failure = await validationFailure(step.deps.validate);
  if (failure !== undefined) {
    fix.undoneValidation = clip(failure);
    warn(`Validation failed after the quick review fix was undone: ${failure}`);
  }
  const exposed = await exposureFailure(session);
  if (exposed === undefined) return;
  const reason = `was undone, but once validation ran again, ${exposed}`;
  await holdFix(fix, session, reason);
  warn(`Quick review fix ${reason}`);
}

/** Save the fix's changes, then put its files back. Returns why that was not done, or undefined. */
async function putBack(fix: RunQuickFixRecord, session: QuickFixSessionResult): Promise<string | undefined> {
  if (!session.undo) return "could not be undone (its files were not copied)";
  try {
    const saved = await session.savePatch?.();
    if (saved) fix.undonePatch = saved;
  } catch (err) {
    // Undoing it now would lose its changes.
    return `was not undone, because its changes could not be saved first (${(err as Error).message})`;
  }
  try {
    fix.changedFiles = await session.undo();
  } catch (err) {
    return `could not be undone (${(err as Error).message})`;
  }
  return undefined;
}

/** Hold the fix: the tree stays as it is for a person to look at, with nothing of the fix staged. */
async function holdFix(fix: RunQuickFixRecord, session: QuickFixSessionResult, reason: string): Promise<void> {
  fix.held = { reason, files: [...fix.changedFiles] };
  try {
    await session.unstage?.();
  } catch (err) {
    warn(`Could not unstage the quick review fix: ${(err as Error).message}`);
  }
}

/** Hold a fix whose files cannot be told from anybody else's: nothing is attributed to it or put back. */
async function holdUnknownFix(step: StepContext, fix: RunQuickFixRecord, session: QuickFixSessionResult, why: string): Promise<void> {
  await holdInPlace(step, fix, session, `was left as it is, because which files it changed cannot be told (${why})`);
}

/** Hold a fix a stopped run may not keep: `missing` is what had not happened yet. */
async function holdStopped(step: StepContext, fix: RunQuickFixRecord, session: QuickFixSessionResult, missing: string): Promise<void> {
  await saveAndHold(step, fix, session, `was left as it is, because the run was stopped before ${missing}`);
}

/** Hold a fix in the tree, its changes saved first when that works. */
async function saveAndHold(step: StepContext, fix: RunQuickFixRecord, session: QuickFixSessionResult, reason: string): Promise<void> {
  try {
    const saved = await session.savePatch?.();
    if (saved) fix.undonePatch = saved;
  } catch (err) {
    warn(`Could not save the quick review fix's changes: ${(err as Error).message}`);
  }
  await holdInPlace(step, fix, session, reason);
}

/** Hold a fix without trying to undo it, and defer what it had fixed. */
async function holdInPlace(step: StepContext, fix: RunQuickFixRecord, session: QuickFixSessionResult, reason: string): Promise<void> {
  await holdFix(fix, session, reason);
  for (const f of step.record.findings) {
    if (f.outcome !== "fixed") continue;
    f.outcome = "deferred";
    f.reason = `the fix ${reason}`;
  }
  warn(`Quick review fix ${reason}`);
}

/** Keep a recorded reason short; the whole output was printed and given to the repair. */
function clip(text: string, max = 1_000): string {
  const one = text.trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
}

/** Save an unusable reply, so its cause can be found; returns what to add to the failure line. */
async function keepReply(deps: QuickReviewStepDeps, source: QuickReplySource, text: string): Promise<string> {
  if (!deps.saveReply) return "";
  try {
    return `; the reply is saved at ${await deps.saveReply(source, text)}`;
  } catch (err) {
    return `; the reply could not be saved: ${(err as Error).message}`;
  }
}

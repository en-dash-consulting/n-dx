/**
 * Reading `run.quickReview` for the running-task page: the stage the quick
 * review step is in, what became of its fix, and each finding with its
 * outcome. Pure — rendering is `live-quick-review.ts`.
 *
 * The server passes hench's record on as it was saved (`RunQuickReviewRecord`
 * in hench's `schema/v1.ts`), so nothing in it is trusted to be present or
 * recognised: a missing field reads as null or empty, and an unknown stage,
 * severity or outcome is shown as written.
 *
 * The words here are shared with the desktop UI; change both together.
 *
 * @module web/viewer/views/live-quick-review-model
 */

import type { LiveTaskRun, RunEventLine } from "../hooks/index.js";
import { plural } from "../utils/format.js";
import { formatMs } from "./live-analyze-model.js";
import { formatUsd } from "./live-model.js";

// ── The record ───────────────────────────────────────────────────────

export interface QuickFinding {
  id: string | null;
  /** Which reviewer reported it; null when it was the check, or was not recorded. */
  reviewer: number | null;
  /** The id of the finding whose problem this one repeats, as the fix session said. */
  sameAs: string | null;
  title: string;
  location: string | null;
  severity: string | null;
  verdict: string | null;
  scenario: string | null;
  /** Known values: fixed, deferred, dropped. */
  outcome: string | null;
  reason: string | null;
  /** Reported by the check of the fix, not by one of the first reviewers. */
  fromCheck: boolean;
}

export interface QuickFix {
  notStarted: string | null;
  error: string | null;
  /** Null when the record does not say; empty when the fix changed nothing. */
  changedFiles: string[] | null;
  /** The last check of the fix; null when none was recorded. */
  check: { notRun: string | null; passed: boolean | null } | null;
  undone: string | null;
  undonePatch: string | null;
  undoneValidation: string | null;
  /** Set when the run stopped without undoing the fix or, beside `undone`, when git shows files it ignored before. */
  held: { reason: string | null; files: string[] } | null;
}

export interface QuickReview {
  /** Set while the step runs, and left behind by a run that died during it. */
  stage: string | null;
  reviews: number | null;
  usable: number | null;
  failures: string[];
  omittedFiles: string[];
  /** Changed files not shown to the reviewers: they may hold changes from before the run. */
  preRunFiles: string[];
  notRun: string | null;
  findings: QuickFinding[];
  fix: QuickFix | null;
  costUsd: number | null;
  durationMs: number | null;
}

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Fields : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function amount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function texts(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => text(v) !== null) : [];
}

function objects(value: unknown): Fields[] {
  return Array.isArray(value) ? value.map(fields).filter((v): v is Fields => v !== null) : [];
}

function findingOf(raw: Fields): QuickFinding {
  const scenario = text(raw.scenario);
  const title = text(raw.title);
  return {
    id: text(raw.id),
    reviewer: amount(raw.reviewer),
    sameAs: text(raw.sameAs),
    title: title ?? scenario ?? text(raw.location) ?? "Untitled finding",
    location: text(raw.location),
    severity: text(raw.severity),
    verdict: text(raw.verdict),
    // Already the heading when there was no title.
    scenario: title ? scenario : null,
    outcome: text(raw.outcome),
    reason: text(raw.reason),
    fromCheck: raw.check !== undefined && raw.check !== null,
  };
}

function fixOf(raw: Fields): QuickFix {
  const check = objects(raw.checks).at(-1);
  const held = fields(raw.held);
  return {
    notStarted: text(raw.notStarted),
    error: text(raw.error),
    changedFiles: Array.isArray(raw.changedFiles) ? texts(raw.changedFiles) : null,
    check: check
      ? { notRun: text(check.notRun), passed: typeof check.passed === "boolean" ? check.passed : null }
      : null,
    undone: text(raw.undone),
    undonePatch: text(raw.undonePatch),
    undoneValidation: text(raw.undoneValidation),
    held: held ? { reason: text(held.reason), files: texts(held.files) } : null,
  };
}

/** The run's quick review, or null when it has none. */
export function quickReviewOf(run: LiveTaskRun): QuickReview | null {
  const raw = fields(run.quickReview);
  if (!raw) return null;
  const fix = fields(raw.fix);
  return {
    stage: text(raw.stage),
    reviews: amount(raw.reviews),
    usable: amount(raw.usable),
    failures: texts(raw.failures),
    omittedFiles: texts(raw.omittedFiles),
    preRunFiles: texts(raw.preRunFiles),
    notRun: text(raw.notRun),
    findings: objects(raw.findings).map(findingOf),
    fix: fix ? fixOf(fix) : null,
    costUsd: amount(raw.costUsd),
    durationMs: amount(raw.durationMs),
  };
}

/**
 * How the summary of a quick review's own progress events begins. Hench sends
 * them with the review pass's `review_started` kind, so this is what tells the
 * two apart. A test pins it to hench's source.
 */
export const QUICK_REVIEW_EVENT_PREFIX = "Quick review";

/** Whether a progress event is the quick review's, not the review pass's. */
export function isQuickReviewEvent(event: RunEventLine): boolean {
  return event.summary.startsWith(QUICK_REVIEW_EVENT_PREFIX);
}

// ── Progress ─────────────────────────────────────────────────────────

/** Running, over, or cut short because the run ended during the step. */
export type QuickReviewPhase = "running" | "ended" | "interrupted";

/**
 * `dead` is the live feed's verdict that no process is executing the run
 * (`isDeadRun`), whose record then still says "running".
 */
export function quickReviewPhase(run: LiveTaskRun, quick: QuickReview, dead = false): QuickReviewPhase {
  if (quick.stage === null) return "ended";
  return run.status === "running" && !dead ? "running" : "interrupted";
}

const NUMBER_WORDS: readonly string[] = ["No", "One", "Two", "Three", "Four", "Five"];

function reviewingLabel(reviews: number | null): string {
  if (!reviews) return "Reviewing. Fresh reviewers read the change.";
  const count = NUMBER_WORDS[reviews] ?? String(reviews);
  return reviews === 1
    ? `Reviewing. ${count} fresh reviewer reads the change.`
    : `Reviewing. ${count} fresh reviewers read the change.`;
}

const STAGES: ReadonlyArray<{ key: string; label: (quick: QuickReview) => string }> = [
  { key: "reviewing", label: (quick) => reviewingLabel(quick.reviews) },
  { key: "fixing", label: () => "Fixing what they found" },
  { key: "testing", label: () => "Validating the fix" },
  { key: "checking", label: () => "Checking the fix" },
];

export interface QuickStageRow {
  key: string;
  label: string;
  state: "done" | "current" | "pending";
}

/** The four stages with the step's place among them; none is current for a stage this build does not know. */
export function quickStages(quick: QuickReview): QuickStageRow[] {
  const at = STAGES.findIndex((s) => s.key === quick.stage);
  return STAGES.map((stage, i) => ({
    key: stage.key,
    label: stage.label(quick),
    state: i < at ? "done" : i === at ? "current" : "pending",
  }));
}

/** The stage in words, or as written when this build does not know it. */
export function quickStageLabel(quick: QuickReview): string {
  return STAGES.find((s) => s.key === quick.stage)?.label(quick) ?? quick.stage ?? "";
}

export function quickInterruptedLine(quick: QuickReview): string {
  return `The run ended during quick review, at: ${quickStageLabel(quick).replace(/\.$/, "")}.`;
}

// ── What came of it ──────────────────────────────────────────────────

const OUTCOME_LABEL: Readonly<Record<string, string>> = {
  fixed: "fixed",
  deferred: "left for later",
  dropped: "not worth fixing",
};
const OUTCOME_ORDER: readonly string[] = Object.keys(OUTCOME_LABEL);

export function quickOutcomeLabel(outcome: string | null): string {
  if (outcome === null) return "no outcome recorded";
  return OUTCOME_ORDER.includes(outcome) ? OUTCOME_LABEL[outcome]! : outcome;
}

export const SEVERITY_ORDER: readonly string[] = ["critical", "high", "medium", "low"];
const VERDICT_ORDER: readonly string[] = ["must-fix", "should-fix", "not-worth-fixing", "out-of-scope"];

/** The value's place in `order`; missing and unknown values come last. */
export function rankIn(order: readonly string[], value: string | null): number {
  const i = value === null ? -1 : order.indexOf(value);
  return i < 0 ? order.length : i;
}

/** The finding with the highest severity, then the strongest verdict, then the first reported. */
function worstOf(findings: readonly QuickFinding[]): QuickFinding {
  return findings.reduce((worst, f) =>
    (rankIn(SEVERITY_ORDER, f.severity) - rankIn(SEVERITY_ORDER, worst.severity)
      || rankIn(VERDICT_ORDER, f.verdict) - rankIn(VERDICT_ORDER, worst.verdict)) < 0 ? f : worst);
}

/** One problem: the worst rated finding reporting it, and its other reports in the order they came. */
export interface QuickProblem {
  finding: QuickFinding;
  repeats: QuickFinding[];
  /** What became of the problem; see {@link problemOutcome}. */
  outcome: string | null;
  /** Its findings did not all end the same way, so each needs its own outcome shown. */
  mixed: boolean;
}

/** Left for later when any report of it is, then fixed, then the first other one that was not dropped. */
function problemOutcome(findings: readonly QuickFinding[]): string | null {
  const open = findings.map((f) => f.outcome).filter((o) => o !== "dropped");
  if (open.length === 0) return "dropped";
  return ["deferred", "fixed"].find((o) => open.includes(o)) ?? open[0]!;
}

/**
 * The findings by problem, in the order first reported. A `sameAs` naming no
 * earlier finding of the record reads as absent.
 */
export function quickProblems(quick: QuickReview): QuickProblem[] {
  const groups: QuickFinding[][] = [];
  const byId = new Map<string, QuickFinding[]>();
  for (const f of quick.findings) {
    let group = f.sameAs === null ? undefined : byId.get(f.sameAs);
    if (group) {
      group.push(f);
    } else {
      group = [f];
      groups.push(group);
    }
    if (f.id !== null) byId.set(f.id, group);
  }
  return groups.map((group) => {
    const finding = worstOf(group);
    return {
      finding,
      repeats: group.filter((f) => f !== finding),
      outcome: problemOutcome(group),
      mixed: group.some((f) => f.outcome !== finding.outcome),
    };
  });
}

/** "2 problems in 6 findings", or null when no finding repeats another. */
export function quickProblemsLine(quick: QuickReview): string | null {
  const problems = quickProblems(quick).length;
  return problems === quick.findings.length
    ? null
    : `${plural(problems, "problem", "problems")} in ${plural(quick.findings.length, "finding", "findings")}`;
}

/** "reported by 3 reviewers" for a repeated problem; null for any other, or when no reviewer was recorded. */
export function quickReportedBy({ finding, repeats }: QuickProblem): string | null {
  const reviewers = new Set([finding, ...repeats].map((f) => f.reviewer).filter((r) => r !== null)).size;
  return repeats.length > 0 && reviewers > 0 ? `reported by ${plural(reviewers, "reviewer", "reviewers")}` : null;
}

export interface QuickOutcomeCount {
  outcome: string | null;
  label: string;
  count: number;
}

/** Problems per outcome, the known ones first in a fixed order. */
export function quickOutcomeCounts(quick: QuickReview): QuickOutcomeCount[] {
  const counts = new Map<string | null, number>();
  for (const p of quickProblems(quick)) counts.set(p.outcome, (counts.get(p.outcome) ?? 0) + 1);
  return [...counts.entries()]
    .sort(([a], [b]) => rankIn(OUTCOME_ORDER, a) - rankIn(OUTCOME_ORDER, b))
    .map(([outcome, count]) => ({ outcome, label: quickOutcomeLabel(outcome), count }));
}

export interface QuickResult {
  /** One plain sentence or two. */
  line: string;
  /** Shown after `line`, so it starts with a capital whatever hench recorded. */
  reason: string | null;
  /** The fix, or the whole step, did not do what it set out to. */
  warn: boolean;
}

/** What became of the fix, once the step is over. */
export function quickResult(quick: QuickReview): QuickResult {
  const result = resultOf(quick);
  const reason = result.reason?.trimStart() ?? null;
  return { ...result, reason: reason && reason.charAt(0).toUpperCase() + reason.slice(1) };
}

function resultOf(quick: QuickReview): QuickResult {
  if (quick.notRun) return { line: "Quick review did not run.", reason: quick.notRun, warn: true };
  const fix = quick.fix;
  if (!fix) {
    const fixable = quick.findings.some((f) => f.verdict === "must-fix" || f.verdict === "should-fix");
    return fixable
      ? { line: "No fix session ran.", reason: "The run recorded no reason.", warn: true }
      : { line: "Nothing to fix.", reason: null, warn: false };
  }
  if (fix.notStarted) return { line: "No fix session ran.", reason: fix.notStarted, warn: true };
  if (fix.held) {
    return {
      line: fix.undone
        ? "The fix was undone, but git shows files it ignored before, so the task was not completed. " +
          "Put the ignore rules back, then commit the task's work without those files."
        : "The run stopped before it completed the task, and the fix was not undone. " +
          "Look for it in the last commit, the index and the working tree.",
      // Hench words the reason to follow "The quick review fix".
      reason: fix.held.reason ? `The fix ${fix.held.reason}` : "The run recorded no reason.",
      warn: true,
    };
  }
  if (fix.undone) return { line: "The fix was undone. The change itself is as it was.", reason: fix.undone, warn: true };
  // Records from before `held` name a failed undo only in the session's error.
  if (fix.check?.passed === false || fix.error?.includes("could not be undone")) {
    return { line: "The fix failed and is still in the change.", reason: fix.error, warn: true };
  }
  if (fix.changedFiles?.length === 0) {
    return { line: "The fix session changed no file.", reason: fix.error, warn: fix.error !== null };
  }
  if (fix.check?.passed) {
    return { line: "The fix was kept. It passed validation and the check.", reason: fix.error, warn: fix.error !== null };
  }
  if (fix.changedFiles === null) {
    return { line: "What the fix changed was not recorded.", reason: fix.check?.notRun ?? fix.error, warn: true };
  }
  return {
    line: "Kept, but nobody checked the fix.",
    reason: fix.check?.notRun ?? fix.error ?? "The run recorded no check.",
    warn: true,
  };
}

/** What else the step recorded about its reviewers, the files they were not shown, and the fix. */
export function quickNotes({ failures, omittedFiles, preRunFiles, fix }: QuickReview): string[] {
  const notes = [...failures];
  if (omittedFiles.length > 0) notes.push(`Left out of the reviewers' diff, which was too long: ${omittedFiles.join(", ")}`);
  if (preRunFiles.length > 0) {
    notes.push(`Left out of the reviewers' diff, because they may hold changes from before the run: ${preRunFiles.join(", ")}`);
  }
  const notUndone = fix?.undone ? null : fix?.held;
  if (notUndone) notes.push(`Files the fix changed: ${notUndone.files.join(", ") || "not known"}`);
  if (fix?.undoneValidation) notes.push(`Validation failed after the undo: ${fix.undoneValidation}`);
  if (fix?.undonePatch) notes.push(`${notUndone ? "The fix's changes are" : "What the undo took out is"} saved at ${fix.undonePatch}`);
  return notes;
}

/** "2 of 3 reviewers reported", or null when the record does not say. */
export function quickReportersLine(quick: QuickReview): string | null {
  if (quick.usable === null) return null;
  return quick.reviews === null
    ? `${plural(quick.usable, "reviewer", "reviewers")} reported`
    : `${quick.usable} of ${plural(quick.reviews, "reviewer", "reviewers")} reported`;
}

/** What the step cost and how long it took, saying so for a part that was not recorded. */
export function quickCostLine(quick: QuickReview): string {
  const cost = quick.costUsd === null ? "Cost not recorded" : `Cost ${formatUsd(quick.costUsd)}`;
  const time = quick.durationMs === null ? "time not recorded" : `took ${formatMs(quick.durationMs)}`;
  return `${cost} · ${time}`;
}

/** One line for a list: the stage while it runs, else what became of it. */
export function quickReviewLine(run: LiveTaskRun, quick: QuickReview, dead = false): string {
  switch (quickReviewPhase(run, quick, dead)) {
    case "running": return quickStageLabel(quick);
    case "interrupted": return quickInterruptedLine(quick);
    case "ended": {
      const { line, reason } = quickResult(quick);
      return quick.notRun ? `${line} ${reason}` : line;
    }
  }
}

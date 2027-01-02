/**
 * What the desktop app's answer needs from one run record. Web never imports
 * hench, so a record is untyped input: a field that is missing or mistyped is
 * treated as not recorded. Pure.
 *
 * @module web/server/app/run-facts
 */

import { hostname } from "node:os";
import { isRecord } from "../../shared/index.js";
import { CONFIG_FIELD_META } from "../hench-config-fields.js";
import { digestRun, type RunDigest } from "../routes-worktrees.js";
import { readDiagnosis } from "../run-diagnosis.js";
import { planRowsOf, type PlanRow } from "./claude-week.js";
import type { RecordedFinding } from "./findings.js";
import { isTheirs } from "./own-files.js";
import { planLimitOf, type PlanLimit } from "./plan-limit.js";
import type { RunLog } from "./run-log.js";

/** The AI's own message comes first in an error. What follows can be a command's output. */
const MESSAGE_CHARS = 200;

export type QuickStage = "reviewing" | "fixing" | "testing" | "checking";

export interface QuickReviewFacts {
  /** Reviewers asked for. */
  reviewers: number;
  /** Those that gave no usable report, from 1. */
  failed: number[];
  /** No reviewer read anything. */
  notRun: boolean;
  findings: RecordedFinding[];
  /** What it is doing. Absent once it has ended. */
  stage?: QuickStage;
  /** The fix session has ended and settled the findings. */
  fixed: boolean;
  /** One for each check of the fix, in order. */
  checks: Array<{ ran: boolean; done: boolean }>;
  undone?: string;
}

export interface DraftCopy {
  path: string;
  /** The person's unsaved file. */
  copyOf: string;
  saved?: true;
}

export interface RunFacts extends Pick<
  RunDigest,
  "status" | "startedAt" | "finishedAt" | "lastActivityAt" | "host" | "pid" | "worktreeRoot" | "vendor" | "taskTitle"
> {
  id: string;
  taskId: string;
  diagnosis?: { class: string; action?: string };
  /** It failed because the AI's plan had no room left. */
  planLimit?: PlanLimit;
  /** What the AI said of its plan while it worked. */
  planUsage?: PlanRow[];
  reviewGated: boolean;
  /** Files the person had not saved when it began, and that were not as they left them at its end. */
  unsavedTouched?: string[];
  /** Why it stopped: files of the build hold what one of the person's unsaved files did. `saved` when the AI committed it itself. */
  draftCopies?: DraftCopy[];
  /** Without those, the files that were unsaved when it began and that the AI named in its last words. Not known to be why it stopped. */
  mentioned?: string[];
  commits: Array<{ sha: string; subject: string }>;
  quick?: QuickReviewFacts;
  /** The full test gate ran, and how it went. */
  gate?: { passed: boolean };
  log: RunLog;
}

/** Null when the record names no run or no task: it cannot be shown under anything. */
export function runFactsOf(record: Record<string, unknown>): Omit<RunFacts, "log"> | null {
  const digest = digestRun(record);
  if (!digest.id || !digest.taskId || !digest.status) return null;
  const { id, taskId, status, startedAt, finishedAt, lastActivityAt, host, pid, worktreeRoot, vendor, taskTitle } = digest;
  const diagnosis = readDiagnosis(record.diagnosis);
  const failedAt = Date.parse(finishedAt ?? lastActivityAt ?? startedAt ?? "") || 0;
  const planLimit = typeof record.error === "string" ? planLimitOf(record.error.slice(0, MESSAGE_CHARS), failedAt) : undefined;
  // Of the plan of whoever ran it.
  const planUsage = ranHere({ host }) ? planRowsOf(record.planUsage) : [];
  const unsavedTouched = ranHere({ host }) ? touchedOf(record) : [];
  const isOurs = ranHere({ host }) && status !== "completed";
  const draftCopies = isOurs ? draftCopiesOf(record) : [];
  const mentioned = isOurs && draftCopies.length === 0 ? mentionedOf(record).filter((path) => !unsavedTouched.includes(path)) : [];
  const quick = quickOf(record.quickReview);
  const gate = recordOf(record.testGate);
  return {
    id, taskId, status, startedAt, finishedAt, lastActivityAt, host, pid, worktreeRoot, vendor, taskTitle,
    ...(diagnosis ? { diagnosis: { class: diagnosis.class, action: diagnosis.actions[0]?.kind } } : {}),
    ...(planLimit ? { planLimit } : {}),
    ...(planUsage.length > 0 ? { planUsage } : {}),
    reviewGated: recordOf(record.review).gated === true,
    ...(unsavedTouched.length > 0 ? { unsavedTouched } : {}),
    ...(draftCopies.length > 0 ? { draftCopies } : {}),
    ...(mentioned.length > 0 ? { mentioned } : {}),
    commits: listOf(record.commits).flatMap((c) =>
      typeof c.sha === "string" && typeof c.subject === "string" ? [{ sha: c.sha, subject: c.subject }] : []),
    ...(quick ? { quick } : {}),
    ...(gate.ran === true ? { gate: { passed: gate.passed === true } } : {}),
  };
}

/**
 * Whether it ran on this computer, or does not say where. A project can share
 * its runs, and what somebody else's says of their AI is not so here.
 */
export function ranHere(run: Pick<RunFacts, "host">): boolean {
  return !run.host || run.host === hostname();
}

/** A new file the build copied from one of the person's is on that list too, and is not theirs. */
function touchedOf({ unsavedBefore, unsavedTouched }: Record<string, unknown>): string[] {
  const before = new Set(listOf(unsavedBefore).map((file) => file.path));
  return strings(unsavedTouched).filter((path) => before.has(path) && isTheirs(path));
}

function draftCopiesOf({ unsavedRefusal }: Record<string, unknown>): DraftCopy[] {
  const { code, files } = recordOf(unsavedRefusal);
  if (code !== "unsaved-draft-copied") return [];
  return listOf(files).flatMap(({ path, copyOf, commit }) => (
    typeof path === "string" && typeof copyOf === "string" && isTheirs(copyOf)
      ? [{ path, copyOf, ...(typeof commit === "string" ? { saved: true as const } : {}) }] : []));
}

/** The person's files its last run is about, as far as its record says. */
export function filesAbout({ draftCopies = [], mentioned = [], unsavedTouched = [] }: Partial<RunFacts>): string[] {
  const about = [...draftCopies.map(({ copyOf }) => copyOf), ...mentioned];
  return [...new Set(about)].filter((path) => !unsavedTouched.includes(path));
}

/** Nothing of what the AI said is used but that it named these. */
function mentionedOf({ unsavedBefore, summary }: Record<string, unknown>): string[] {
  if (typeof summary !== "string") return [];
  const paths = listOf(unsavedBefore).flatMap(({ path }) => (typeof path === "string" && isTheirs(path) ? [path] : []));
  return mentionedIn(summary, paths);
}

/** What goes on with a file's name, so that `my-logo.png` and `logo.png.bak` don't name `logo.png`. */
const NAME = "[\\p{L}\\p{M}\\p{N}_/\\\\@~+=-]";

/** Those of `paths` that `text` names: by the whole path, or by the file's name alone when only one of them has it. */
export function mentionedIn(text: string, paths: readonly string[]): string[] {
  const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
  const isOnly = (path: string): boolean => paths.filter((other) => nameOf(other) === nameOf(path)).length === 1;
  const names = paths.flatMap((path) => [[path, path], ...(path.includes("/") && isOnly(path) ? [[nameOf(path), path]] : [])] as Array<[string, string]>);
  const found = new Set<string>();
  let left = text.normalize("NFC");
  // The longest first, and each taken out once it is found: "my logo.png" does not name "logo.png" as well.
  for (const [name, path] of names.sort((a, b) => b[0].length - a[0].length)) {
    const literal = name.normalize("NFC").replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    const sign = new RegExp(`(?<!${NAME}|\\.|${NAME}\\./)(?:\\./)?${literal}(?!${NAME}|\\.[\\p{L}\\p{N}_])`, "gu");
    const without = left.replace(sign, "\0");
    if (without !== left) found.add(path);
    left = without;
  }
  return paths.filter((path) => found.has(path));
}

/** The most reviewers hench starts. The field list is held to hench's own schema. */
const MOST_REVIEWERS = CONFIG_FIELD_META.find((f) => f.path === "quickReview.reviews")!.max!;

/** Its review names a number of reviewers there can't be, so that part of it is left out. */
export function hasDamagedReview({ quickReview }: Record<string, unknown>): boolean {
  return isRecord(quickReview) && !isReviewers(quickReview.reviews);
}

function isReviewers(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MOST_REVIEWERS;
}

function quickOf(value: unknown): QuickReviewFacts | undefined {
  if (!isRecord(value) || !isReviewers(value.reviews)) return undefined;
  const fix = recordOf(value.fix);
  return {
    reviewers: value.reviews,
    failed: strings(value.failures).flatMap((f) => Number(/^reviewer (\d+):/.exec(f)?.[1] ?? 0) || []),
    notRun: value.notRun !== undefined,
    findings: listOf(value.findings).flatMap(findingOf),
    ...(isQuickStage(value.stage) ? { stage: value.stage } : {}),
    fixed: isRecord(value.fix) && fix.notStarted === undefined,
    checks: listOf(fix.checks).map((c) => ({ ran: c.notRun === undefined, done: c.passed !== undefined || c.notRun !== undefined })),
    ...(typeof fix.undone === "string" ? { undone: fix.undone } : {}),
  };
}

function findingOf(f: Record<string, unknown>): RecordedFinding[] {
  const { id, title, outcome } = f;
  if (typeof id !== "string" || typeof title !== "string") return [];
  if (outcome !== "fixed" && outcome !== "deferred" && outcome !== "dropped") return [];
  return [{
    id, title, outcome,
    ...(typeof f.reviewer === "number" ? { reviewer: f.reviewer } : {}),
    ...(typeof f.check === "number" ? { check: f.check } : {}),
    ...(typeof f.location === "string" ? { location: f.location } : {}),
    ...(typeof f.severity === "string" ? { severity: f.severity } : {}),
    ...(typeof f.verdict === "string" ? { verdict: f.verdict } : {}),
    ...(typeof f.reason === "string" ? { reason: f.reason } : {}),
    ...(typeof f.sameAs === "string" ? { sameAs: f.sameAs } : {}),
  }];
}

function isQuickStage(value: unknown): value is QuickStage {
  return value === "reviewing" || value === "fixing" || value === "testing" || value === "checking";
}

function recordOf(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function listOf(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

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
  const quick = quickOf(record.quickReview);
  const gate = recordOf(record.testGate);
  return {
    id, taskId, status, startedAt, finishedAt, lastActivityAt, host, pid, worktreeRoot, vendor, taskTitle,
    ...(diagnosis ? { diagnosis: { class: diagnosis.class, action: diagnosis.actions[0]?.kind } } : {}),
    ...(planLimit ? { planLimit } : {}),
    ...(planUsage.length > 0 ? { planUsage } : {}),
    reviewGated: recordOf(record.review).gated === true,
    ...(unsavedTouched.length > 0 ? { unsavedTouched } : {}),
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

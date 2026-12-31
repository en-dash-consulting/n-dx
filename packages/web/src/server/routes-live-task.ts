/**
 * The running-task page's facts — one read per task.
 *
 * GET /api/live/task/:taskId — the task as the served worktree's PRD knows
 * it (title, description, acceptance criteria, priority, epic chain), every
 * hench run of it in that worktree, newest first, and the turn limit runs are
 * held to. Each run carries what the page's header and side column show:
 * tokens and their price, model and weight, where it runs, how it was
 * started, its heartbeat, and the last lines of its log.
 *
 * Scoped to the request's workspace like every other per-worktree route: a
 * task running in another worktree is opened under that worktree's
 * `/w/<key>/` prefix, so `ctx` is already the right one. The progress events
 * and the full log are not here — they stream through the tail routes
 * (`GET /api/hench/runs/:id/events` and `/log`), which this page follows.
 *
 * @module web/server/routes-live-task
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { resolveLayout } from "@n-dx/llm-client";
import type { ServerContext } from "./types.js";
import { errorResponse, jsonResponse } from "./response-utils.js";
import { readRunDigests, type RunDigestTokens } from "./routes-worktrees.js";
import { dashboardExecutionsFor } from "./routes-hench.js";
import { loadHenchConfig } from "./hench-config-fields.js";
import { heartbeatAgeMs, isRunStale } from "./run-staleness.js";
import { isValidRunId, readLogTailLines, realpathOrNull, resolveRunLogFile } from "./run-tail.js";
import { estimateCostFromTotals, walkTree, prdLayout } from "./rex-gateway.js";
import { itemTypeOf } from "../shared/index.js";
import { itemLinkRefs } from "./tracker/link-refs.js";
import { loadPRDSync, shortTitleField } from "./prd-io.js";
import { readLiveReviewReport, type LiveReviewReport } from "./live-review-report.js";

/** Lines of log the Work tab shows under the step stream. */
export const LIVE_TASK_LOG_TAIL_LINES = 5;

export interface LiveTaskChainLink {
  id: string;
  title: string;
  itemType: string;
}

export interface LiveTaskItem {
  id: string;
  title: string;
  /** The page is headed by it in place of the title, which is the tooltip. */
  shortTitle?: string;
  description: string | null;
  status: string;
  priority: string | null;
  acceptanceCriteria: string[];
  /** The tracker work refs the task links to: v2 issues, v1 links. */
  links: string[];
  /** Ancestors, epic first. */
  epicChain: LiveTaskChainLink[];
}

/** What the adversarial review recorded on the run, reduced to what the page says about it. */
export interface LiveTaskReview {
  /** Why the review could not run, when it could not. */
  failed: string | null;
  /** The detail the run recorded with {@link failed}. */
  detail: string | null;
  findings: number | null;
  unresolved: number | null;
}

/** The review the run was launched with (`--review`), as hench recorded it at launch. */
export interface LiveTaskReviewPlan {
  model: string | null;
  /** `flag`, `vendor-config`, `shared-config` or `vendor-default`; other text passes through. */
  modelSource: string | null;
  /** `--review-optional`. */
  optional: boolean;
}

/** What the reviewer spent, apart from the work. */
export interface LiveTaskReviewSpend {
  turns: number;
  tokens: number;
  costUsd: number;
}

export interface LiveTaskRun {
  runId: string;
  status: string;
  startedAt: string | null;
  finishedAt: string | null;
  lastActivityAt: string | null;
  heartbeatAgeMs: number | null;
  stale: boolean;
  turns: number | null;
  tokens: RunDigestTokens & { total: number };
  /** USD, priced with the same table as `ndx usage`. */
  costUsd: number;
  /** From the dashboard's own stream, for runs it started; null otherwise. */
  tokensPerSecond: number | null;
  model: string | null;
  vendor: string | null;
  weight: string | null;
  worktreeRoot: string | null;
  branch: string | null;
  startHead: string | null;
  /** Hench process pid; null once finished. */
  pid: number | null;
  /** Null once finished: the dashboard forgets its executions when they end. */
  startedFrom: "dashboard" | "terminal" | null;
  /** A dashboard start passed `--reset-deferred`; false for terminal starts and finished runs. */
  resetDeferred: boolean;
  /** The run's final summary or its error, once it has one. */
  outcome: string | null;
  review: LiveTaskReview | null;
  /** Null when the run was not started with `--review` (or predates the record of it). */
  reviewPlan: LiveTaskReviewPlan | null;
  reviewSpend: LiveTaskReviewSpend | null;
  /** The reviewer's report, once it has written one; null before that and when the review failed. */
  reviewReport: LiveReviewReport | null;
  /**
   * The run's quick review as hench saved it (`RunQuickReviewRecord` in hench's
   * `schema/v1.ts`), unknown fields included, so readers must expect any of it
   * to be missing. Only paths under the repository are changed: see {@link quickReviewOf}.
   * Null when the run has none.
   */
  quickReview: Record<string, unknown> | null;
  /** Last non-blank lines of the run's log, colour codes removed. */
  logTail: string[];
}

export interface LiveTaskSnapshot {
  generatedAt: string;
  taskId: string;
  /** Null when this worktree's PRD does not have the task. */
  task: LiveTaskItem | null;
  /** Newest first. */
  runs: LiveTaskRun[];
  /** The configured turn limit, or null when hench has no config here. */
  maxTurns: number | null;
  /**
   * Which PRD layout this worktree keeps.
   *
   * The viewer needs it to file a follow-up: on v2 a parent is refused
   * outright (`routes-rex/items.ts`), so the capture has to open an Inbox
   * change instead. Nothing else in the viewer knew the layout.
   */
  prdLayout: "v1" | "v2";
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readRunRecord(runsDir: string, runId: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(runsDir, `${runId}.json`), "utf-8"));
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function findTask(rexDir: string, taskId: string): LiveTaskItem | null {
  const doc = loadPRDSync(rexDir);
  if (!doc) return null;
  for (const { item, parents } of walkTree(doc.items)) {
    if (item.id !== taskId) continue;
    return {
      id: item.id,
      title: item.title,
      ...shortTitleField(item),
      description: str(item.description),
      status: item.status,
      priority: item.priority ?? null,
      acceptanceCriteria: [...(item.acceptanceCriteria ?? [])],
      links: itemLinkRefs(item as { issues?: unknown; links?: unknown }),
      epicChain: parents.map((p) => ({ id: p.id, title: p.title, itemType: itemTypeOf(p) })),
    };
  }
  return null;
}

function priceTokens(tokens: RunDigestTokens, model: string | null): number {
  const billable = {
    inputTokens: tokens.input,
    outputTokens: tokens.output,
    cacheCreationTokens: tokens.cacheCreationInput,
    cacheReadTokens: tokens.cacheReadInput,
  };
  return estimateCostFromTotals(billable, { [model ?? "unknown"]: billable }).totalRaw;
}

function reviewOf(record: Record<string, unknown>): LiveTaskReview | null {
  const review = record.review;
  if (!review || typeof review !== "object") return null;
  const r = review as Record<string, unknown>;
  return {
    failed: str(r.failed),
    detail: str(r.detail),
    findings: typeof r.findingCount === "number" ? r.findingCount : null,
    unresolved: typeof r.unresolvedCount === "number" ? r.unresolvedCount : null,
  };
}

function reviewPlanOf(record: Record<string, unknown>): LiveTaskReviewPlan | null {
  const plan = record.reviewPlan;
  if (!plan || typeof plan !== "object") return null;
  const p = plan as Record<string, unknown>;
  return { model: str(p.model), modelSource: str(p.modelSource), optional: p.optional === true };
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function reviewSpendOf(record: Record<string, unknown>, model: string | null): LiveTaskReviewSpend | null {
  const spend = record.reviewSpend;
  if (!spend || typeof spend !== "object") return null;
  const s = spend as Record<string, unknown>;
  const tokens: RunDigestTokens = {
    input: num(s.input),
    output: num(s.output),
    cacheCreationInput: num(s.cacheCreationInput),
    cacheReadInput: num(s.cacheReadInput),
  };
  return {
    turns: num(s.turns),
    tokens: tokens.input + tokens.output + tokens.cacheCreationInput + tokens.cacheReadInput,
    costUsd: priceTokens(tokens, model),
  };
}

/** `path` relative to the repository, with `/`; undefined when it lies outside or is not a path. */
function repoRelativePath(projectDir: string, path: unknown): string | undefined {
  if (typeof path !== "string" || path.length === 0) return undefined;
  const absolute = resolve(projectDir, path);
  // Hench may have recorded the resolved form of a directory opened through a link.
  for (const root of [projectDir, realpathOrNull(projectDir)]) {
    if (root === null) continue;
    const rel = relative(root, absolute);
    if (rel.length > 0 && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) return rel.split(sep).join("/");
  }
  return undefined;
}

/** A copy of `source` with the path at `key` made repo-relative, or left out when it cannot be. */
function withRepoPath(source: Record<string, unknown>, key: string, projectDir: string): Record<string, unknown> {
  const { [key]: path, ...rest } = source;
  const rel = repoRelativePath(projectDir, path);
  return rel === undefined ? rest : { ...rest, [key]: rel };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Where a path in a message starts. Not after a closing bracket: that may end a folder's name. */
const PATH_START = /(?<=^|[\s"'`(<[{>=,;:|])/.source;
/** Where one ends, full stops aside. Not at an opening bracket: that may go on with a folder's name. */
const PATH_END = /(?=\.*(?:$|[\s"'`)>\]}<=,;:|]))/.source;

/**
 * A function that makes every path under the repository relative in a message.
 * A path that only contains the repository's (`/backup/repo/a` for `/repo`),
 * or starts like it (`/repo-other/a`), is another place and stays.
 * `anyCase` is for text whose case was not kept.
 */
function repoPathStripper(projectDir: string, anyCase = process.platform === "win32"): (text: string) => string {
  const patterns = [...new Set([projectDir, realpathOrNull(projectDir) ?? projectDir])].map((root) => {
    const path = root.split(/[\\/]/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\\\/]");
    // The repository itself becomes `.`; the captured separator says something under it follows.
    return new RegExp(`${PATH_START}(?:file:[\\\\/]{2,3})?${path}(?:[\\\\/]*${PATH_END}|([\\\\/]+))`, anyCase ? "gi" : "g");
  });
  return (text) => patterns.reduce((out, pattern) => out.replace(pattern, (_match, inside?: string) => inside ? "" : "."), text);
}

/** `value` with `change` applied to every text in it, keys included. */
function mapTexts(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === "string") return change(value);
  if (Array.isArray(value)) return value.map((v) => mapTexts(v, change));
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [change(key), mapTexts(v, change)]));
}

type FindingKey = (finding: Record<string, unknown>) => string | undefined;

/** The file part of a location, and a title in lower case: the keys of hench's `countQuickReviewers`. */
const findingFile: FindingKey = (f) => str(f.location)?.split(":")[0]!.trim() || undefined;
const findingTitle: FindingKey = (f) => str(f.title)?.trim().toLowerCase() || undefined;

/** How many distinct reviewers reported a finding under each key. */
function countReviewers(findings: readonly Record<string, unknown>[], keyOf: FindingKey): Map<string, number> {
  const reviewers = new Map<string, Set<number>>();
  for (const f of findings) {
    const key = keyOf(f);
    if (key === undefined || typeof f.reviewer !== "number") continue;
    reviewers.set(key, (reviewers.get(key) ?? new Set<number>()).add(f.reviewer));
  }
  return new Map([...reviewers].map(([key, set]) => [key, set.size]));
}

/**
 * Saved reviewer counts, counted again from the findings as the answer shows
 * them, since two spellings of one file become one key. A saved key that no
 * finding `before` explains is kept, changed by `strip`.
 */
function recount(
  saved: Record<string, unknown>,
  before: readonly Record<string, unknown>[],
  after: readonly Record<string, unknown>[],
  keyOf: FindingKey,
  strip: (key: string) => string,
): Record<string, unknown> {
  const explained = countReviewers(before, keyOf);
  const kept = Object.entries(saved).filter(([key]) => !explained.has(key)).map(([key, count]) => [strip(key), count] as const);
  return Object.fromEntries([...kept, ...countReviewers(after, keyOf)]);
}

function findingsOf(quick: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(quick.findings) ? quick.findings.filter(isObject) : [];
}

/** The saved `quickReview` block, whole, with every path under the repository made relative, keys included. */
function quickReviewOf(record: Record<string, unknown>, projectDir: string): Record<string, unknown> | null {
  if (!isObject(record.quickReview)) return null;
  const quick = withRepoPath(record.quickReview, "reportPath", projectDir);
  if (isObject(quick.fix)) quick.fix = withRepoPath(quick.fix, "undonePatch", projectDir);
  const strip = repoPathStripper(projectDir);
  const answer = mapTexts(quick, strip) as Record<string, unknown>;
  const before = findingsOf(quick);
  const after = findingsOf(answer);
  if (isObject(quick.reviewersByFile)) {
    answer.reviewersByFile = recount(quick.reviewersByFile, before, after, findingFile, strip);
  }
  if (isObject(quick.reviewersByTitle)) {
    // Its keys are in lower case, and so is any path in them.
    answer.reviewersByTitle = recount(quick.reviewersByTitle, before, after, findingTitle, repoPathStripper(projectDir, true));
  }
  return answer;
}

function maxTurnsOf(projectDir: string): number | null {
  const value = loadHenchConfig(projectDir)?.maxTurns;
  return typeof value === "number" && value > 0 ? value : null;
}

/** Build the answer for one task in the served worktree. Exported for tests. */
export function buildLiveTaskSnapshot(
  ctx: ServerContext,
  taskId: string,
  now = Date.now(),
  // Passed in rather than read here: `prdLayout` is async and this builder
  // is not. The route resolves it; v1 is the safe default for a caller that
  // does not, since a v1 follow-up simply keeps its parent.
  layout: "v1" | "v2" = "v1",
): LiveTaskSnapshot {
  const henchDir = resolveLayout(ctx.projectDir).henchDir;
  const runsDir = join(henchDir, "runs");
  const execution = dashboardExecutionsFor(ctx.projectDir)
    .find((e) => e.taskId === taskId && (e.status === "starting" || e.status === "running"));

  const runs: LiveTaskRun[] = [];
  for (const digest of readRunDigests(ctx.projectDir)) {
    if (digest.taskId !== taskId || digest.id === null || digest.status === null || !isValidRunId(digest.id)) continue;
    const record = readRunRecord(runsDir, digest.id) ?? {};
    const running = digest.status === "running";
    // A task runs at most once at a time per worktree, so a live dashboard
    // execution of it is this run — the rule `GET /api/live` uses too.
    const ownExecution = running ? execution : undefined;
    const log = resolveRunLogFile({ run: { ...record, id: digest.id }, runsDir, worktreeRoot: ctx.projectDir }, [ctx.projectDir]);
    const tokens = { ...digest.tokens, total: digest.tokens.input + digest.tokens.output + digest.tokens.cacheCreationInput + digest.tokens.cacheReadInput };
    const review = reviewOf(record);
    const reviewPlan = reviewPlanOf(record);
    const reviewerModel = reviewPlan?.model ?? str((record.review as { model?: unknown } | undefined)?.model) ?? digest.model;
    runs.push({
      runId: digest.id,
      status: digest.status,
      startedAt: digest.startedAt,
      finishedAt: digest.finishedAt,
      lastActivityAt: digest.lastActivityAt,
      heartbeatAgeMs: running ? heartbeatAgeMs(digest.lastActivityAt, now) : null,
      stale: running && isRunStale(digest.lastActivityAt, now),
      turns: digest.turns,
      tokens,
      costUsd: priceTokens(digest.tokens, digest.model),
      tokensPerSecond: ownExecution?.tokensPerSecond ?? null,
      model: digest.model,
      vendor: digest.vendor,
      weight: str(record.weight),
      worktreeRoot: digest.worktreeRoot,
      branch: digest.branch,
      startHead: str(record.startHead),
      pid: running ? digest.pid : null,
      startedFrom: running ? (ownExecution ? "dashboard" : "terminal") : null,
      resetDeferred: ownExecution?.resetDeferred === true,
      outcome: running ? null : str(record.error) ?? str(record.summary),
      review,
      reviewPlan,
      reviewSpend: reviewSpendOf(record, reviewerModel),
      reviewReport: review || reviewPlan ? readLiveReviewReport(henchDir, digest.id) : null,
      quickReview: quickReviewOf(record, ctx.projectDir),
      logTail: log ? readLogTailLines(log.path, LIVE_TASK_LOG_TAIL_LINES) : [],
    });
  }
  runs.sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""));

  return {
    generatedAt: new Date(now).toISOString(),
    taskId,
    prdLayout: layout,
    task: findTask(ctx.rexDir, taskId),
    runs,
    maxTurns: maxTurnsOf(ctx.projectDir),
  };
}

// ---------------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------------

const TASK_PATH = /^\/api\/live\/task\/([^/]+)$/;

/** Handle GET /api/live/task/:taskId. Returns true if the request was handled. */
export async function handleLiveTaskRoute(req: IncomingMessage, res: ServerResponse, ctx: ServerContext): Promise<boolean> {
  const match = TASK_PATH.exec((req.url || "/").split("?")[0]);
  if (!match || (req.method || "GET") !== "GET") return false;
  let taskId: string;
  try {
    taskId = decodeURIComponent(match[1]);
  } catch {
    errorResponse(res, 400, "Malformed task id");
    return true;
  }
  const layout = (await prdLayout(ctx.rexDir)) === "v2" ? "v2" : "v1";
  jsonResponse(res, 200, buildLiveTaskSnapshot(ctx, taskId, Date.now(), layout));
  return true;
}

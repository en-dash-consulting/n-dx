/**
 * Work's statistics trends: one row per day for the Statistics carousel.
 *
 *   GET /api/hench/trends?days=N → { generatedAt, sprintDays, days: TrendDay[] }  (oldest first)
 *
 * Each day counts the PRD's leaf items completed that day (their
 * `completedAt`), and the runs that finished that day (`finishedAt`, from the
 * hench runs directory): how many, how many failed, how many completed, and
 * their tokens. Days are UTC calendar days. The viewer folds days into sprints
 * itself; `sprintDays` is the length Settings holds (`web.sprintDays`, else
 * {@link DEFAULT_SPRINT_DAYS}), sent along so one read serves both views.
 *
 * Read-only: the PRD and the run records are read, nothing is written.
 *
 * @module web/server/routes-work-trends
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { resolveLayout } from "@n-dx/llm-client";
import type { ServerContext } from "./types.js";
import { errorResponse, jsonResponse } from "./response-utils.js";
import { loadPRDSync } from "./prd-io.js";
import { walkTree } from "./rex-gateway.js";
import { readNdxConfig } from "./ndx-config-file.js";
import { DEFAULT_SPRINT_DAYS, sprintDaysOf } from "./routes-project-settings.js";

const TRENDS_PATH = "/api/hench/trends";
/** Twelve weeks: six two-week sprints, or the last twelve weeks of days. */
export const DEFAULT_TREND_DAYS = 84;
export const MAX_TREND_DAYS = 365;

/**
 * Run statuses that end in failure, as hench counts them (`FAILED_RUN_STATUSES`
 * in hench `schema/v1.ts`). Mirrored, not imported: web reaches hench only by
 * spawning it, and the run file's `status` string is the shared contract.
 */
const FAILED_RUN_STATUSES: ReadonlySet<string> = new Set([
  "failed", "timeout", "budget_exceeded", "error_transient", "cancelled",
]);

/** One day of the trends. */
export interface TrendDay {
  /** UTC calendar day, `YYYY-MM-DD`. */
  date: string;
  /** Leaf PRD items (the work itself) completed that day. */
  tasksCompleted: number;
  /** Runs that finished that day, whatever their outcome. */
  runsFinished: number;
  /** Of those, the ones that ended in failure. */
  runsFailed: number;
  /** Of those, the ones that completed. */
  runsCompleted: number;
  /** Tokens (input + output, cache included) the finished runs used. */
  tokens: number;
}

/** What the trends read from an item: enough to tell finished leaf work. */
export interface TrendItem {
  status?: string;
  completedAt?: string;
  children?: readonly unknown[];
}

/** What the trends read from a run record. */
export interface TrendRun {
  status?: unknown;
  finishedAt?: unknown;
  tokenUsage?: unknown;
}

function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function tokensOf(usage: unknown): number {
  if (!usage || typeof usage !== "object") return 0;
  const u = usage as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return n(u.input) + n(u.output) + n(u.cacheCreationInput) + n(u.cacheReadInput);
}

/** The trends over the `days` UTC days ending today (`now`), oldest first. */
export function computeWorkTrends(
  items: Iterable<TrendItem>,
  runs: Iterable<TrendRun>,
  { days, now }: { days: number; now: number },
): TrendDay[] {
  const today = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
  const rows: TrendDay[] = [];
  const byDate = new Map<string, TrendDay>();
  for (let i = days - 1; i >= 0; i--) {
    const row = { date: dayKey(today - i * 86_400_000), tasksCompleted: 0, runsFinished: 0, runsFailed: 0, runsCompleted: 0, tokens: 0 };
    rows.push(row);
    byDate.set(row.date, row);
  }
  const rowAt = (iso: unknown): TrendDay | undefined => {
    if (typeof iso !== "string") return undefined;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? byDate.get(dayKey(ms)) : undefined;
  };

  for (const item of items) {
    // A leaf is the work; a parent completes because its children did, and counting it too would double them.
    if (item.status !== "completed" || (item.children?.length ?? 0) > 0) continue;
    const row = rowAt(item.completedAt);
    if (row) row.tasksCompleted++;
  }
  for (const run of runs) {
    const status = typeof run.status === "string" ? run.status : "";
    if (status === "running" || status === "") continue;
    const row = rowAt(run.finishedAt);
    if (!row) continue;
    row.runsFinished++;
    if (FAILED_RUN_STATUSES.has(status)) row.runsFailed++;
    if (status === "completed") row.runsCompleted++;
    row.tokens += tokensOf(run.tokenUsage);
  }
  return rows;
}

/** Every run record in `runsDir`; unreadable ones are skipped. */
function readRuns(runsDir: string): TrendRun[] {
  let files: string[];
  try {
    files = readdirSync(runsDir).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const runs: TrendRun[] = [];
  for (const file of files) {
    try {
      const run = JSON.parse(readFileSync(join(runsDir, file), "utf-8")) as Record<string, unknown>;
      runs.push({ status: run.status, finishedAt: run.finishedAt, tokenUsage: run.tokenUsage });
    } catch {
      // A run being written, or a stray file: not a day's figure.
    }
  }
  return runs;
}

/** The `days` query parameter, clamped; the default when absent or not a number. */
export function parseTrendDays(url: string): number {
  const q = url.indexOf("?");
  const raw = q === -1 ? null : new URLSearchParams(url.slice(q)).get("days");
  const n = raw === null ? NaN : Number.parseInt(raw, 10);
  return Number.isFinite(n) ? Math.max(1, Math.min(MAX_TREND_DAYS, n)) : DEFAULT_TREND_DAYS;
}

/** Handle the trends route. Resolves true when the request was it. */
export function handleWorkTrendsRoute(req: IncomingMessage, res: ServerResponse, ctx: ServerContext): boolean {
  const url = req.url || "/";
  if (url.split("?")[0] !== TRENDS_PATH) return false;
  if ((req.method || "GET") !== "GET") {
    errorResponse(res, 405, "Method not allowed");
    return true;
  }
  const doc = loadPRDSync(ctx.rexDir);
  const items = doc ? [...walkTree(doc.items)].map(({ item }) => item as TrendItem) : [];
  const runs = readRuns(join(resolveLayout(ctx.projectDir).henchDir, "runs"));
  const now = Date.now();
  const sprintDays = sprintDaysOf(readNdxConfig(ctx.projectDir)) ?? DEFAULT_SPRINT_DAYS;
  jsonResponse(res, 200, {
    generatedAt: new Date(now).toISOString(),
    sprintDays,
    days: computeWorkTrends(items, runs, { days: parseTrendDays(url), now }),
  });
  return true;
}

/**
 * How much of its week's plan Claude says is used, from what hench kept of it
 * on the run records. Claude says it only now and then. Pure.
 *
 * @module web/server/app/claude-week
 */

import { isRecord } from "../../shared/index.js";
import type { PlanFigure } from "./plan-limit.js";

const WEEK_MS = 7 * 24 * 3_600_000;

/** What was said of one window. Times are in milliseconds since 1970. */
export interface PlanRow {
  window: "week" | "five-hour";
  used: number;
  resets: number;
  at: number;
}

/** The rows of a record's `planUsage`. One that is not as it should be is passed over. */
export function planRowsOf(value: unknown): PlanRow[] {
  return !Array.isArray(value) ? [] : value.flatMap((row): PlanRow[] => {
    if (!isRecord(row)) return [];
    const { window, used } = row;
    const [resets, at] = [momentOf(row.resetsAt), momentOf(row.recordedAt)];
    if (window !== "week" && window !== "five-hour") return [];
    if (typeof used !== "number" || !(used >= 0 && used <= 1) || Number.isNaN(resets) || Number.isNaN(at)) return [];
    return [{ window, used, resets, at }];
  });
}

const momentOf = (value: unknown): number => (typeof value === "string" ? Date.parse(value) : NaN);

/** The newest figure over all runs, also when its week has ended. Null when there is none. */
export function claudeWeekOf(runs: ReadonlyArray<{ vendor: string | null; planUsage?: PlanRow[] }>): PlanFigure | null {
  const rows = runs.flatMap((run) => (run.vendor === "claude" ? run.planUsage ?? [] : []));
  const newest = (window: PlanRow["window"]): PlanRow | undefined =>
    rows.filter((row) => row.window === window).sort((a, b) => b.at - a.at)[0];
  const [week, short] = [newest("week"), newest("five-hour")];
  if (!week) return null;
  const full = [week, short].flatMap((row) => (row && row.used >= 1 ? [row.resets] : []));
  return {
    used: week.used,
    usedAt: iso(week.at),
    began: iso(week.resets - WEEK_MS),
    resets: iso(week.resets),
    ...(short ? { window: { left: Math.round((1 - short.used) * 1000) / 1000, resets: iso(short.resets) } } : {}),
    ...(full.length > 0 ? { fullUntil: iso(Math.max(...full)) } : {}),
  };
}

const iso = (ms: number): string => new Date(ms).toISOString();

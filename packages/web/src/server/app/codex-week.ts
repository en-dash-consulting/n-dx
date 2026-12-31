/**
 * How much of its week's plan Codex says is used, from its own session files.
 *
 * Those files hold everything that was said to Codex. Only the end of the
 * newest few is read, only a row that starts as a token count is parsed, and
 * only its plan figures leave this module. Nothing else is kept or logged.
 *
 * @module web/server/app/codex-week
 */

import { readdirSync } from "node:fs";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { isRecord } from "../../shared/index.js";
import type { ReadFiles } from "./kept.js";
import type { PlanFigure } from "./plan-limit.js";

const NEWEST_FILES = 4;
/** A session file is megabytes long, and its last figure is near the end. */
const END_BYTES = 256 * 1024;
const WEEK_MINUTES = 10_080;
const FIVE_HOURS_MINUTES = 300;

export function codexSessionsDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.CODEX_HOME || join(homedir(), ".codex"), "sessions");
}

/** The newest figure recorded, also when its week has ended. Null when there is none. */
export async function readCodexWeek(sessionsDir: string, files: ReadFiles): Promise<PlanFigure | null> {
  const rows = (await Promise.all(newestSessions(sessionsDir, files).map(endOf))).flatMap((text) => text.split("\n").flatMap(figureIn));
  return rows.sort((a, b) => b.usedAt.localeCompare(a.usedAt))[0] ?? null;
}

/** Folders are named for the year, the month and the day, and files for their moment, so the last name is the newest. */
function newestSessions(sessionsDir: string, files: ReadFiles): string[] {
  const found: string[] = [];
  const look = (dir: string, depth: number): void => {
    // A new entry changes its folder's stamp.
    files.watch(dir);
    for (const name of namesIn(dir, depth)) {
      if (found.length === NEWEST_FILES) return;
      if (depth < 3) look(join(dir, name), depth + 1);
      else found.push(join(dir, name));
    }
  };
  look(sessionsDir, 0);
  for (const path of found) files.watch(path);
  return found;
}

function namesIn(dir: string, depth: number): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => (depth < 3 ? e.isDirectory() && /^\d+$/.test(e.name) : e.isFile() && /^rollout-.*\.jsonl$/.test(e.name)))
      .map((e) => e.name).sort().reverse();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

async function endOf(path: string): Promise<string> {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const buffer = Buffer.alloc(Math.min(size, END_BYTES));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, size - buffer.length);
    return buffer.toString("utf-8", 0, bytesRead);
  } finally {
    await file.close();
  }
}

/** Only a token count starts this way: in what somebody wrote, a quotation mark is escaped. */
const TOKEN_COUNT = /^\{[^{}]{0,200}"type":\s*"event_msg",\s*"payload":\s*\{\s*"type":\s*"token_count"/;

/** The week's figure in a row, or nothing. A row cut off at either end is passed over. */
function figureIn(line: string): PlanFigure[] {
  if (!TOKEN_COUNT.test(line)) return [];
  let row: unknown;
  try {
    row = JSON.parse(line);
  } catch {
    // Cut off while Codex writes it. The error would quote the row, so it is not logged.
    return [];
  }
  const figure = isRecord(row) && isRecord(row.payload) ? figureOf(row.timestamp, row.payload.rate_limits) : null;
  return figure ? [figure] : [];
}

interface Window {
  used: number;
  began: number;
  resets: number;
}

function figureOf(timestamp: unknown, limits: unknown): PlanFigure | null {
  const at = typeof timestamp === "string" ? Date.parse(timestamp) : NaN;
  if (Number.isNaN(at) || !isRecord(limits)) return null;
  const windows = [limits.primary, limits.secondary];
  const week = windowOf(windows, WEEK_MINUTES);
  if (!week) return null;
  const short = windowOf(windows, FIVE_HOURS_MINUTES);
  // It names what was reached without saying which window, so the week's end is only for when no window is full.
  const full = [week, short].filter((w): w is Window => w !== undefined && w.used >= 1).map((w) => w.resets);
  if (full.length === 0 && typeof limits.rate_limit_reached_type === "string") full.push(week.resets);
  return {
    used: week.used,
    usedAt: iso(at),
    began: iso(week.began),
    resets: iso(week.resets),
    ...(short ? { window: { left: Math.round((1 - short.used) * 1000) / 1000, resets: iso(short.resets) } } : {}),
    ...(full.length > 0 ? { fullUntil: iso(Math.max(...full)) } : {}),
  };
}

/** Told by its length: which of the two is the week is not always the same. */
function windowOf(windows: readonly unknown[], minutes: number): Window | undefined {
  const window = windows.find((w) => isRecord(w) && w.window_minutes === minutes);
  if (!isRecord(window)) return undefined;
  const { used_percent: percent, resets_at: seconds } = window;
  if (typeof percent !== "number" || percent < 0 || typeof seconds !== "number" || seconds <= 0 || seconds > 1e11) return undefined;
  return { used: Math.min(percent / 100, 1), began: seconds * 1000 - minutes * 60_000, resets: seconds * 1000 };
}

const iso = (ms: number): string => new Date(ms).toISOString();

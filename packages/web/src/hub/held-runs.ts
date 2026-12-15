/**
 * Dashboard runs that stopped between tasks for an update hold, as the hub
 * collects them from each project server to put back at the head of its queue.
 *
 * The project server records such a run when its `ndx work` exits with the
 * held-for-update outcome; `POST /api/hench/execute/held/take` hands each one
 * over once, with the options, mode and remaining count it should resume with.
 *
 * @module web/hub/held-runs
 */

import { isRecord, RUN_MODES } from "../shared/index.js";
import type { RunMode, RunOptions } from "../shared/index.js";
import type { QueueEntry } from "./admission.js";
import { loopbackUrl, tokenHeaders } from "./loopback.js";

/** One held run, as the hub queues it (without its project, which the caller knows). */
export type HeldRunEntry = Pick<QueueEntry, "workspace" | "taskId" | "options" | "mode" | "iterations">;

/** Read one held run off the wire; null for anything malformed. */
export function readHeldRun(raw: unknown): HeldRunEntry | null {
  if (!isRecord(raw) || typeof raw.taskId !== "string" || !raw.taskId) return null;
  if (raw.workspace !== null && typeof raw.workspace !== "string") return null;
  const mode = typeof raw.mode === "string" && RUN_MODES.has(raw.mode) ? (raw.mode as RunMode) : undefined;
  return {
    workspace: raw.workspace,
    taskId: raw.taskId,
    ...(isRecord(raw.options) ? { options: raw.options as RunOptions } : {}),
    ...(mode ? { mode } : {}),
    ...(mode === "iterations" && typeof raw.iterations === "number" ? { iterations: raw.iterations } : {}),
  };
}

function workspaceHeader(workspace: string | null): Record<string, string> {
  return workspace ? { "x-ndx-workspace": workspace } : {};
}

async function postJson(port: number, path: string, token: string | null, workspace: string | null, body: unknown, timeoutMs: number): Promise<Response> {
  return fetch(loopbackUrl(port, path), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...tokenHeaders(token), ...workspaceHeader(workspace) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/**
 * Give a restarted project server back the held runs the hub took from its
 * predecessor (`POST /api/hench/execute/held/restore`), so it shows them as
 * paused, Stop removes them, and the hub's replay resumes them. Null on
 * success; otherwise why not.
 */
export async function restoreHeldExecutions(
  port: number,
  token: string | null,
  workspace: string | null,
  runs: readonly HeldRunEntry[],
  timeoutMs = 10_000,
): Promise<string | null> {
  try {
    const res = await postJson(port, "/api/hench/execute/held/restore", token, workspace, { held: runs }, timeoutMs);
    if (res.ok) return null;
    const body: unknown = await res.json().catch(() => null);
    return isRecord(body) && typeof body.error === "string" ? body.error : `HTTP ${res.status}`;
  } catch (err) {
    return `its server could not be reached: ${(err as Error).message}`;
  }
}

/** One paused epic-by-epic run as a project server exports it. */
export interface PausedEpicRun {
  workspace: string | null;
  state: Record<string, unknown>;
}

/**
 * The epic-by-epic runs a project server has paused
 * (`POST /api/rex/execute/handover/export`); they are recorded nowhere else.
 * A server that predates the route (404) has none; null when it could not be
 * read.
 */
export async function exportPausedEpicRuns(port: number, token: string | null, timeoutMs = 3_000): Promise<PausedEpicRun[] | null> {
  try {
    const res = await postJson(port, "/api/rex/execute/handover/export", token, null, {}, timeoutMs);
    if (res.status === 404) return [];
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (!isRecord(body) || !Array.isArray(body.runs)) return null;
    return body.runs.filter((run): run is PausedEpicRun =>
      isRecord(run) && isRecord(run.state) && (run.workspace === null || typeof run.workspace === "string"));
  } catch {
    return null;
  }
}

/** Give a restarted project server back an epic-by-epic run it had paused. Null on success; otherwise why not. */
export async function restoreEpicRun(
  port: number,
  token: string | null,
  run: PausedEpicRun,
  timeoutMs = 10_000,
): Promise<string | null> {
  try {
    const res = await postJson(port, "/api/rex/execute/handover/restore", token, run.workspace, { state: run.state }, timeoutMs);
    return res.ok ? null : `HTTP ${res.status}`;
  } catch (err) {
    return `its server could not be reached: ${(err as Error).message}`;
  }
}

/**
 * Take the held runs a project server recorded. An unreachable server, one
 * that predates the route (404) or any other failure answers none: the next
 * sweep asks again, and the server keeps what it did not hand over.
 */
export async function takeHeldExecutions(port: number, token: string | null, timeoutMs = 2_000): Promise<HeldRunEntry[]> {
  try {
    const res = await fetch(loopbackUrl(port, "/api/hench/execute/held/take"), {
      method: "POST",
      headers: tokenHeaders(token),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return [];
    const body: unknown = await res.json();
    if (!isRecord(body) || !Array.isArray(body.held)) return [];
    return body.held.map(readHeldRun).filter((run): run is HeldRunEntry => run !== null);
  } catch {
    return [];
  }
}

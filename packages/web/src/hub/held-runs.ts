/**
 * Dashboard runs that stopped between tasks for an update hold, as the hub
 * collects them from each project server to put back at the head of its queue.
 *
 * The project server records such a run when its `ndx work` exits with the
 * held-for-update outcome. `POST /api/hench/execute/held/take` offers each one,
 * under a stable `heldId`, with the options, mode, queue boundary and remaining
 * count it should resume with, until the hub acknowledges it
 * (`POST /api/hench/execute/held/ack`) after queuing it.
 *
 * @module web/hub/held-runs
 */

import { isRecord, RUN_MODES } from "../shared/index.js";
import type { RunMode, RunOptions } from "../shared/index.js";
import type { QueueEntry } from "./admission.js";
import { loopbackUrl, tokenHeaders } from "./loopback.js";

/** One held run, as the hub queues it (without its project, which the caller knows). */
export type HeldRunEntry = Pick<QueueEntry, "workspace" | "taskId" | "options" | "mode" | "iterations" | "queueOnly">;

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
    ...(raw.queueOnly === true ? { queueOnly: true as const } : {}),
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
 * Tell a project server the update hold ended without a restart, so it
 * continues the epic-by-epic runs the hold paused (`POST
 * /api/rex/execute/handover/resume-held`); it still checks the hold file and
 * the trust gate itself. A server that predates the route (404) has none to
 * continue. Null on success; otherwise why not.
 */
export async function resumeHeldEpicRuns(port: number, token: string | null, timeoutMs = 3_000): Promise<string | null> {
  try {
    const res = await postJson(port, "/api/rex/execute/handover/resume-held", token, null, {}, timeoutMs);
    return res.ok || res.status === 404 ? null : `HTTP ${res.status}`;
  } catch (err) {
    return `its server could not be reached: ${(err as Error).message}`;
  }
}

/** A held run as a project server offers it: acknowledged by `heldId` once queued. */
export interface OfferedHeldRun {
  /** Null from a server that predates acknowledgment: it marked the run taken as it answered. */
  heldId: string | null;
  run: HeldRunEntry;
}

/**
 * Why a queued resume is dropped when its project server's process changed:
 * held runs live in that process's memory, so the restart lost them.
 */
export const HELD_LOST_ON_RESTART =
  "Its project server restarted while the run was paused for the update, and the paused run was lost with it. Start it again.";

/** What a project server's `held/take` answered. */
export interface HeldOffer {
  /**
   * The server process that answered; null from a server that predates it.
   * Another id than last time means a restart lost every run it held.
   */
  instance: string | null;
  /** Held runs the hub has not acknowledged, offered again until it does. */
  held: OfferedHeldRun[];
  /**
   * Every held run the server still records, acknowledged or not; null from a
   * server that predates the list, whose queued resumes cannot be reconciled.
   */
  holding: Array<Pick<HeldRunEntry, "workspace" | "taskId">> | null;
}

/**
 * Ask a project server for its held runs. Null when it could not be read —
 * unreachable, predating the route (404) or anything else: the next sweep
 * asks again, and the server keeps offering what was not acknowledged.
 */
export async function takeHeldExecutions(port: number, token: string | null, timeoutMs = 2_000): Promise<HeldOffer | null> {
  try {
    const res = await postJson(port, "/api/hench/execute/held/take", token, null, {}, timeoutMs);
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (!isRecord(body) || !Array.isArray(body.held)) return null;
    const held = body.held.flatMap((raw): OfferedHeldRun[] => {
      const run = readHeldRun(raw);
      if (!run || !isRecord(raw)) return [];
      return [{ heldId: typeof raw.heldId === "string" && raw.heldId ? raw.heldId : null, run }];
    });
    const holding = Array.isArray(body.holding)
      ? body.holding.flatMap((raw) => {
        const run = readHeldRun(raw);
        return run ? [{ workspace: run.workspace, taskId: run.taskId }] : [];
      })
      : null;
    const instance = typeof body.instance === "string" && body.instance ? body.instance : null;
    return { instance, held, holding };
  } catch {
    return null;
  }
}

/**
 * Tell a project server these held runs are queued, so it stops offering them
 * and stops counting them as waiting for the hub. Null on success; otherwise
 * why not — they are offered again, and acknowledged, on a later sweep.
 */
export async function acknowledgeHeldExecutions(
  port: number,
  token: string | null,
  ids: readonly string[],
  timeoutMs = 2_000,
): Promise<string | null> {
  try {
    const res = await postJson(port, "/api/hench/execute/held/ack", token, null, { ids }, timeoutMs);
    return res.ok ? null : `HTTP ${res.status}`;
  } catch (err) {
    return `its server could not be reached: ${(err as Error).message}`;
  }
}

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

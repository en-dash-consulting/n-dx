/**
 * Execution routes: epic-by-epic orchestration, status, pause, resume, and
 * the hub's hand-over of a paused run across a restart.
 *
 * Manages the in-memory execution state machine that runs hench
 * sequentially across epics, with pause/resume support.
 *
 * No dashboard surface calls these routes any more: the Epic-by-Epic panel is
 * no longer rendered, because this path runs `hench run` from the project's own
 * build (it fails outside the n-dx monorepo), records a failed epic as
 * completed, and bypasses the hub queue and the throttle. The routes stay until
 * the planned Run queue panel replaces them (--loop / --epic / --epic-by-epic
 * through the hub).
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { spawnManaged, terminateManagedTree, type ManagedChild } from "@n-dx/llm-client";
import type { ServerContext } from "../types.js";
import { resolveOwnPackageCli } from "../own-cli.js";
import { isProjectRestricted, refuseWhileRestricted } from "../trust-gate.js";
import { heldForUpdate, holdableRun, refuseWhileHeldForUpdate, UPDATE_PAUSED_MESSAGE } from "../update-hold.js";
import { WorkspaceScoped } from "../workspace-scoped.js";
import { jsonResponse, errorResponse, readBody, errorMessage } from "../response-utils.js";
import type { WebSocketBroadcaster } from "../websocket.js";
import { findItemById, appendLog, loadPRDOr404 } from "./rex-route-helpers.js";
import { loadPRDSync } from "../prd-io.js";

import {
  computeStats,
  type PRDItem,
} from "../rex-gateway.js";
import { isRootType, itemTypeOf } from "../../shared/index.js";

// ---------------------------------------------------------------------------
// Execution types
// ---------------------------------------------------------------------------

/** Per-epic progress tracked during execution. */
interface EpicExecutionProgress {
  id: string;
  title: string;
  status: "pending" | "running" | "completed" | "skipped" | "failed";
  tasksTotal: number;
  tasksCompleted: number;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
}

/** Global execution state (one execution at a time). */
interface ExecutionState {
  status: "idle" | "running" | "paused" | "completed" | "failed";
  startedAt?: string;
  finishedAt?: string;
  currentEpicId?: string;
  currentEpicIndex: number;
  epics: EpicExecutionProgress[];
  error?: string;
}

// ---------------------------------------------------------------------------
// Per-workspace state
// ---------------------------------------------------------------------------

/** Everything one workspace's epic-by-epic execution owns. Reset on server restart. */
interface ExecutionSlot {
  state: ExecutionState;
  /** The current hench child process (if any). */
  henchProcess: ManagedChild | null;
  /** Context and broadcast saved during execution for resume. */
  savedCtx: ServerContext | null;
  savedBroadcast: WebSocketBroadcaster | undefined;
}

// One execution at a time per WORKSPACE: worktree A's epic run neither blocks
// nor reports in worktree B.
const executionSlots = new WorkspaceScoped<ExecutionSlot>(() => ({
  state: { status: "idle", currentEpicIndex: -1, epics: [] },
  henchProcess: null,
  savedCtx: null,
  savedBroadcast: undefined,
}));

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Broadcast the current execution state over WebSocket. */
function broadcastExecutionState(slot: ExecutionSlot, broadcast?: WebSocketBroadcaster): void {
  if (!broadcast) return;
  broadcast({
    type: "rex:execution-progress",
    state: getExecutionStatusPayload(slot),
    timestamp: new Date().toISOString(),
  });
}

/** Build the status payload returned by the status endpoint and broadcasts. */
function getExecutionStatusPayload(slot: ExecutionSlot) {
  const { status, startedAt, finishedAt, currentEpicId, currentEpicIndex, epics, error } = slot.state;
  const totalEpics = epics.length;
  const completedEpics = epics.filter((e) => e.status === "completed").length;
  const totalTasks = epics.reduce((s, e) => s + e.tasksTotal, 0);
  const completedTasks = epics.reduce((s, e) => s + e.tasksCompleted, 0);
  return {
    status,
    startedAt,
    finishedAt,
    currentEpicId,
    currentEpicIndex,
    totalEpics,
    completedEpics,
    totalTasks,
    completedTasks,
    percentComplete: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0,
    epics: epics.map((e) => ({ ...e })),
    error,
  };
}

/** Refresh epic task counts from the PRD on disk. */
function refreshEpicProgress(ctx: ServerContext): void {
  const slot = executionSlots.get(ctx);
  const doc = loadPRDSync(ctx.rexDir);
  if (!doc) return;
  for (const ep of slot.state.epics) {
    const epicItem = findItemById(doc.items, ep.id);
    if (!epicItem) continue;
    const stats = computeStats(epicItem.children ?? []);
    ep.tasksTotal = stats.total;
    ep.tasksCompleted = stats.completed;
  }
}

/**
 * Run the hench CLI for one epic.
 * Returns a promise that resolves when hench exits.
 */
async function runHenchForEpic(ctx: ServerContext, epicId: string): Promise<{ code: number | null; signal: string | null; held: boolean }> {
  const slot = executionSlots.get(ctx);
  // This server's own hench, never one under the analyzed project.
  const { bin: binPath, args: prefixArgs } = resolveOwnPackageCli("@n-dx/hench", "hench", "hench");
  const binArgs = [...prefixArgs, "run", "--epic=" + epicId, "--loop", "--auto", ctx.projectDir];
  // The loop stops between tasks for the hub's update hold and resumes after it.
  const holdable = holdableRun();

  const handle = spawnManaged(binPath, binArgs, {
    cwd: ctx.projectDir,
    stdio: "pipe",
    windowsHide: true,
    env: { ...process.env, ...holdable.env },
    // A server killed outright runs no shutdown; hench then stops its own tree,
    // the vendor CLI behind its `.cmd` shim included. Only for this server's own
    // hench run by node, which installs the watch: a `hench` found on PATH may
    // be a shim between this process and it, and would outlive the server.
    ...(binPath === "node" ? { parentWatch: true } : {}),
  });

  slot.henchProcess = handle;

  const result = await handle.done;
  if (slot.henchProcess === handle) slot.henchProcess = null;
  // The loop stopped between tasks for the hub's update hold: it says so in its outcome file.
  const outcome = holdable.takeOutcome();
  const held = result.exitCode === 0 && outcome !== null;
  return { code: result.exitCode, signal: null, held };
}

/**
 * Execute epics sequentially, starting from the current index.
 * Respects pause state and broadcasts progress.
 */
async function executeEpicSequence(ctx: ServerContext, broadcast?: WebSocketBroadcaster): Promise<void> {
  const slot = executionSlots.get(ctx);
  while (slot.state.currentEpicIndex < slot.state.epics.length) {
    // Check for pause
    if (slot.state.status === "paused") return;
    if (slot.state.status !== "running") return;

    const epicIdx = slot.state.currentEpicIndex;
    const epic = slot.state.epics[epicIdx];

    // Refresh task counts before starting
    refreshEpicProgress(ctx);
    broadcastExecutionState(slot, broadcast);

    // Skip epics with no actionable tasks
    if (epic.tasksTotal === 0 || epic.tasksCompleted >= epic.tasksTotal) {
      epic.status = epic.tasksTotal === 0 ? "skipped" : "completed";
      epic.finishedAt = new Date().toISOString();
      slot.state.currentEpicIndex++;
      broadcastExecutionState(slot, broadcast);
      continue;
    }

    // Start this epic
    epic.status = "running";
    epic.startedAt = new Date().toISOString();
    slot.state.currentEpicId = epic.id;
    broadcastExecutionState(slot, broadcast);

    // Run hench for this epic
    const result = await runHenchForEpic(ctx, epic.id);

    // Refresh task counts after hench finishes
    refreshEpicProgress(ctx);

    // Check if we were paused/stopped while hench was running
    // (status can change via pause endpoint during the await above)
    const currentStatus = slot.state.status as ExecutionState["status"];
    // Stopped for an update: pause where it is, as the Pause button would.
    // Resume is refused until the hold ends, then picks this epic up again.
    if (result.held && currentStatus === "running") {
      // The hold may have ended while hench wound down, after the hub's release
      // sweep looked for paused slots: nothing would resume this one, so go on.
      if (!heldForUpdate()) {
        epic.status = "pending";
        epic.startedAt = undefined;
        continue;
      }
      slot.state.status = "paused";
      slot.state.error = UPDATE_PAUSED_MESSAGE;
    }
    if (slot.state.status === "paused") {
      epic.status = "pending"; // Revert to pending — will resume later
      epic.startedAt = undefined;
      broadcastExecutionState(slot, broadcast);
      return;
    }

    if (currentStatus !== "running") return;

    // Mark epic as completed or failed
    if (result.code === 0 || epic.tasksCompleted >= epic.tasksTotal) {
      epic.status = "completed";
    } else {
      // Non-zero exit but some tasks may have completed
      // Mark completed if all tasks done, otherwise move on
      epic.status = epic.tasksCompleted >= epic.tasksTotal ? "completed" : "completed";
    }
    epic.finishedAt = new Date().toISOString();

    slot.state.currentEpicIndex++;
    broadcastExecutionState(slot, broadcast);
  }

  // All epics processed
  if (slot.state.status === "running") {
    slot.state.status = "completed";
    slot.state.finishedAt = new Date().toISOString();
    slot.state.currentEpicId = undefined;

    appendLog(ctx, {
      timestamp: new Date().toISOString(),
      event: "epic_by_epic_completed",
      detail: `Epic-by-epic execution completed. ${slot.state.epics.filter((e) => e.status === "completed").length}/${slot.state.epics.length} epics processed.`,
    });

    broadcastExecutionState(slot, broadcast);
  }
}

// ---------------------------------------------------------------------------
// Route dispatcher
// ---------------------------------------------------------------------------

/** Execution routes: epic-by-epic, status, pause, resume. */
export function routeExecution(
  path: string, method: string,
  req: IncomingMessage, res: ServerResponse, ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): boolean | Promise<boolean> {
  // Starting or resuming runs the agent under this repository's execution
  // config, so both wait until it has been accepted (see trust-gate.ts).
  if (method === "POST" && (path === "execute/epic-by-epic" || path === "execute/resume")
    && refuseWhileRestricted(res, ctx.projectDir)) {
    return true;
  }
  // Neither goes through the hub's queue, so neither sees its update hold:
  // refused here while it is in force (update-hold.ts).
  if (method === "POST" && (path === "execute/epic-by-epic" || path === "execute/resume")
    && refuseWhileHeldForUpdate(res)) {
    return true;
  }

  // POST /api/rex/execute/epic-by-epic — start epic-by-epic execution
  if (path === "execute/epic-by-epic" && method === "POST") {
    return handleStartEpicByEpic(req, res, ctx, broadcast);
  }

  // GET /api/rex/execute/status — current execution state
  if (path === "execute/status" && method === "GET") {
    return handleExecutionStatus(res, ctx);
  }

  // POST /api/rex/execute/pause — pause execution
  if (path === "execute/pause" && method === "POST") {
    return handleExecutionPause(res, ctx, broadcast);
  }

  // POST /api/rex/execute/resume — resume execution
  if (path === "execute/resume" && method === "POST") {
    return handleExecutionResume(res, ctx, broadcast);
  }

  // The hub's hand-over across a restart; the proxy refuses both from anyone else.
  if (path === "execute/handover/export" && method === "POST") {
    jsonResponse(res, 200, { runs: exportPausedEpicRuns() });
    return true;
  }
  if (path === "execute/handover/resume-held" && method === "POST") {
    return handleResumeHeldRuns(res);
  }
  if (path === "execute/handover/restore" && method === "POST") {
    return handleRestorePausedRun(req, res, ctx, broadcast);
  }

  return false;
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

/** Handle POST /api/rex/execute/epic-by-epic — start sequential epic execution. */
async function handleStartEpicByEpic(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  const slot = executionSlots.get(ctx);
  // Don't allow starting if already running
  if (slot.state.status === "running" || slot.state.status === "paused") {
    errorResponse(res, 409, `Execution already ${slot.state.status}. Use pause/resume or wait for completion.`);
    return true;
  }

  const doc = loadPRDOr404(ctx, res);
  if (!doc) return true;

  try {
    const body = await readBody(req, res);
    const input = JSON.parse(body) as {
      /** Optional list of epic IDs to execute (in order). If omitted, all non-completed epics. */
      epicIds?: string[];
    };

    // Build the list of epics to execute
    const allEpics = doc.items.filter((item) => isRootType(itemTypeOf(item)));

    let epicsToRun: PRDItem[];
    if (input.epicIds && input.epicIds.length > 0) {
      epicsToRun = input.epicIds
        .map((id) => allEpics.find((e) => e.id === id))
        .filter((e): e is PRDItem => e != null);
    } else {
      // All epics that aren't fully completed
      epicsToRun = allEpics.filter((epic) => {
        const stats = computeStats(epic.children ?? []);
        return stats.total === 0 || stats.completed < stats.total;
      });
    }

    if (epicsToRun.length === 0) {
      jsonResponse(res, 200, { ok: true, message: "No actionable epics to execute" });
      return true;
    }

    // Initialize execution state
    slot.state = {
      status: "running",
      startedAt: new Date().toISOString(),
      currentEpicIndex: 0,
      epics: epicsToRun.map((epic) => {
        const stats = computeStats(epic.children ?? []);
        return {
          id: epic.id,
          title: epic.title,
          status: "pending" as const,
          tasksTotal: stats.total,
          tasksCompleted: stats.completed,
        };
      }),
    };

    slot.savedCtx = ctx;
    slot.savedBroadcast = broadcast;

    appendLog(ctx, {
      timestamp: new Date().toISOString(),
      event: "epic_by_epic_started",
      detail: `Started epic-by-epic execution with ${epicsToRun.length} epics: ${epicsToRun.map((e) => e.title).join(", ")}`,
    });

    broadcastExecutionState(slot, broadcast);

    // Respond immediately — execution runs in the background
    jsonResponse(res, 200, {
      ok: true,
      epicCount: epicsToRun.length,
      epics: slot.state.epics.map((e) => ({ id: e.id, title: e.title })),
    });

    // Start execution asynchronously (don't await)
    executeEpicSequence(ctx, broadcast).catch((err) => {
      slot.state.status = "failed";
      slot.state.error = errorMessage(err);
      slot.state.finishedAt = new Date().toISOString();
      broadcastExecutionState(slot, broadcast);
    });
  } catch (err) {
    errorResponse(res, 400, errorMessage(err));
  }
  return true;
}

/** Handle GET /api/rex/execute/status — return current execution state. */
function handleExecutionStatus(res: ServerResponse, ctx: ServerContext): boolean {
  const slot = executionSlots.get(ctx);
  // Refresh epic progress if running
  if (slot.savedCtx && (slot.state.status === "running" || slot.state.status === "paused")) {
    refreshEpicProgress(slot.savedCtx);
  }
  jsonResponse(res, 200, getExecutionStatusPayload(slot));
  return true;
}

/** Handle POST /api/rex/execute/pause — pause the current execution. */
function handleExecutionPause(
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): boolean {
  const slot = executionSlots.get(ctx);
  if (slot.state.status !== "running") {
    errorResponse(res, 409, `Cannot pause: execution is ${slot.state.status}`);
    return true;
  }

  slot.state.status = "paused";

  // Kill the current hench process if running
  if (slot.henchProcess) {
    slot.henchProcess.kill("SIGINT");
    slot.henchProcess = null;
  }

  broadcastExecutionState(slot, broadcast);
  jsonResponse(res, 200, { ok: true, status: "paused" });
  return true;
}

/** Handle POST /api/rex/execute/resume — resume a paused execution. */
function handleExecutionResume(
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): boolean {
  const slot = executionSlots.get(ctx);
  if (slot.state.status !== "paused") {
    errorResponse(res, 409, `Cannot resume: execution is ${slot.state.status}`);
    return true;
  }

  continuePausedRun(slot, ctx, broadcast);
  jsonResponse(res, 200, { ok: true, status: "running" });
  return true;
}

/** Run a paused slot on from where it stopped, in the background. */
function continuePausedRun(slot: ExecutionSlot, ctx: ServerContext, broadcast?: WebSocketBroadcaster): void {
  slot.state.status = "running";
  slot.state.error = undefined;
  slot.savedCtx = ctx;
  slot.savedBroadcast = broadcast;
  broadcastExecutionState(slot, broadcast);
  executeEpicSequence(ctx, broadcast).catch((err) => {
    slot.state.status = "failed";
    slot.state.error = errorMessage(err);
    slot.state.finishedAt = new Date().toISOString();
    broadcastExecutionState(slot, broadcast);
  });
}

/**
 * POST /api/rex/execute/handover/resume-held — the hub, once its update hold
 * ended without a restart (released or expired): continue every slot the hold
 * paused (its error is {@link UPDATE_PAUSED_MESSAGE}). One the operator paused
 * stays paused. A slot faces what a Resume press faces: nothing resumes while a
 * hold is in force again or the repository's execution config is unaccepted.
 */
function handleResumeHeldRuns(res: ServerResponse): boolean {
  let resumed = 0;
  if (!heldForUpdate()) {
    for (const slot of executionSlots.values()) {
      const ctx = slot.savedCtx;
      if (slot.state.status !== "paused" || slot.state.error !== UPDATE_PAUSED_MESSAGE || !ctx) continue;
      if (isProjectRestricted(ctx.projectDir)) continue;
      appendLog(ctx, {
        timestamp: new Date().toISOString(),
        event: "epic_by_epic_resumed",
        detail: "Epic-by-epic execution paused for an update continues: the update hold ended.",
      });
      continuePausedRun(slot, ctx, slot.savedBroadcast);
      resumed++;
    }
  }
  jsonResponse(res, 200, { ok: true, resumed });
  return true;
}

// ---------------------------------------------------------------------------
// Hand-over across a hub restart
// ---------------------------------------------------------------------------

/**
 * Every paused epic-by-epic run, for the hub to hand to its successor
 * (`POST /api/rex/execute/handover/export`). Its place is kept only in this
 * server's memory, which the restart ends. A running one is not here: it is
 * live work, and the hub does not restart while there is any.
 */
export function exportPausedEpicRuns(): Array<{ workspace: string | null; state: ExecutionState }> {
  const runs: Array<{ workspace: string | null; state: ExecutionState }> = [];
  for (const slot of executionSlots.values()) {
    if (slot.state.status !== "paused") continue;
    runs.push({ workspace: slot.savedCtx?.workspace ?? null, state: structuredClone(slot.state) });
  }
  return runs;
}

const EPIC_STATUSES = new Set<EpicExecutionProgress["status"]>(["pending", "running", "completed", "skipped", "failed"]);

/** A handed-over paused run read back; null for anything that is not one. */
export function readPausedRun(raw: unknown): ExecutionState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const state = raw as Record<string, unknown>;
  if (state.status !== "paused" || !Number.isInteger(state.currentEpicIndex) || !Array.isArray(state.epics)) return null;
  const epics: EpicExecutionProgress[] = [];
  for (const e of state.epics as Array<Record<string, unknown> | null>) {
    if (!e || typeof e.id !== "string" || typeof e.title !== "string") return null;
    if (typeof e.status !== "string" || !EPIC_STATUSES.has(e.status as EpicExecutionProgress["status"])) return null;
    if (!Number.isInteger(e.tasksTotal) || !Number.isInteger(e.tasksCompleted)) return null;
    epics.push({
      id: e.id,
      title: e.title,
      status: e.status as EpicExecutionProgress["status"],
      tasksTotal: e.tasksTotal as number,
      tasksCompleted: e.tasksCompleted as number,
      ...(typeof e.startedAt === "string" ? { startedAt: e.startedAt } : {}),
      ...(typeof e.finishedAt === "string" ? { finishedAt: e.finishedAt } : {}),
      ...(typeof e.error === "string" ? { error: e.error } : {}),
    });
  }
  const index = state.currentEpicIndex as number;
  if (index < 0 || index > epics.length) return null;
  return {
    status: "paused",
    currentEpicIndex: index,
    epics,
    ...(typeof state.startedAt === "string" ? { startedAt: state.startedAt } : {}),
    ...(typeof state.currentEpicId === "string" ? { currentEpicId: state.currentEpicId } : {}),
    ...(typeof state.error === "string" ? { error: state.error } : {}),
  };
}

/**
 * POST /api/rex/execute/handover/restore `{ state }` — the hub, after a
 * restart: a run this workspace's previous server had paused. One the hold
 * paused (its error is {@link UPDATE_PAUSED_MESSAGE}) continues where it
 * stopped, unless a hold is in force again; one the operator paused stays
 * paused for them to resume.
 */
async function handleRestorePausedRun(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  let state: ExecutionState | null;
  try {
    state = readPausedRun((JSON.parse(await readBody(req, res)) as { state?: unknown }).state);
  } catch (err) {
    errorResponse(res, 400, errorMessage(err));
    return true;
  }
  if (!state) {
    errorResponse(res, 400, "state must be a paused epic-by-epic run");
    return true;
  }
  const slot = executionSlots.get(ctx);
  if (slot.state.status === "running" || slot.state.status === "paused") {
    errorResponse(res, 409, `Execution already ${slot.state.status}`);
    return true;
  }
  slot.state = state;
  slot.savedCtx = ctx;
  slot.savedBroadcast = broadcast;
  // Continuing runs the agent, so it faces what a Resume press faces.
  const resume = state.error === UPDATE_PAUSED_MESSAGE && !heldForUpdate() && !isProjectRestricted(ctx.projectDir);
  appendLog(ctx, {
    timestamp: new Date().toISOString(),
    event: "epic_by_epic_handed_over",
    detail: resume
      ? "Epic-by-epic execution paused for an update continues after the restart."
      : "Epic-by-epic execution paused before the restart stays paused.",
  });
  jsonResponse(res, 200, { ok: true, status: resume ? "running" : "paused" });
  if (!resume) {
    broadcastExecutionState(slot, broadcast);
    return true;
  }
  slot.state.status = "running";
  slot.state.error = undefined;
  broadcastExecutionState(slot, broadcast);
  executeEpicSequence(ctx, broadcast).catch((err) => {
    slot.state.status = "failed";
    slot.state.error = errorMessage(err);
    slot.state.finishedAt = new Date().toISOString();
    broadcastExecutionState(slot, broadcast);
  });
  return true;
}

// ---------------------------------------------------------------------------
// Shutdown
// ---------------------------------------------------------------------------

/** Epic-by-epic executions running (or holding a hench process) across every workspace. */
export function rexExecutionsInFlight(): number {
  return Array.from(executionSlots.values())
    .filter((slot) => slot.henchProcess !== null || slot.state.status === "running").length;
}

/**
 * Result returned by {@link shutdownRexExecution}.
 *
 * Callers (e.g. `gracefulShutdown` in start.ts) use this to build a final
 * verification summary for the rex epic-by-epic execution component.
 */
export interface ShutdownRexResult {
  /** Whether a rex epic-by-epic hench process was running at shutdown time. */
  hadActiveProcess: boolean;
  /** Whether the process was successfully terminated (false if it errored or was not present). */
  terminated: boolean;
}

/**
 * Terminate any active rex epic-by-epic hench process.
 *
 * Called during server graceful shutdown to ensure the hench child spawned
 * by the rex execution engine is cleaned up alongside the hench-route
 * executions. Mirrors the pattern used by `shutdownActiveExecutions` in
 * routes-hench.ts.
 *
 * @param gracePeriodMs  How long to wait for graceful SIGTERM before
 *                       sending SIGKILL (default: HENCH_SHUTDOWN_TIMEOUT_MS
 *                       env var, or 5 000 ms).
 * @returns Result indicating whether the process was present and terminated.
 */
export async function shutdownRexExecution(
  gracePeriodMs: number = Number(process.env["HENCH_SHUTDOWN_TIMEOUT_MS"] ?? 5_000),
): Promise<ShutdownRexResult> {
  const running = Array.from(executionSlots.values()).filter((slot) => slot.henchProcess !== null);
  if (running.length === 0) return { hadActiveProcess: false, terminated: false };

  let allTerminated = true;
  for (const slot of running) {
    const handle = slot.henchProcess!;
    const pid = handle.pid;
    const pidInfo = pid != null ? ` (pid ${pid})` : "";
    slot.henchProcess = null;

    console.log(`[shutdown] terminating rex epic-by-epic execution${pidInfo}`);
    try {
      await terminateManagedTree(handle, gracePeriodMs);
      console.log(`[shutdown] rex epic-by-epic execution${pidInfo} terminated`);
    } catch (err) {
      const error = err as Error;
      console.error(`[shutdown] rex epic-by-epic execution${pidInfo} failed to terminate: ${error.message}`);
      allTerminated = false;
    }

    if (slot.state.status === "running" || slot.state.status === "paused") {
      slot.state.status = "failed";
      slot.state.error = "Server shutting down";
      slot.state.finishedAt = new Date().toISOString();
    }
  }

  return { hadActiveProcess: true, terminated: allTerminated };
}

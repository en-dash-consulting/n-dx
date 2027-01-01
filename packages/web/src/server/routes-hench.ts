/**
 * Hench API routes — agent run history, workflow configuration, and templates.
 *
 * All endpoints are under /api/hench/.
 *
 * GET    /api/hench/runs                  — list runs with summary (newest first, ?limit=N;
 *                                            ?scope=repo merges every worktree's runs, each
 *                                            annotated with its worktree)
 * GET    /api/hench/runs/:id              — full run detail with transcript (?scope=repo
 *                                            searches every worktree)
 * GET    /api/hench/runs/health           — staleness and liveness of running runs, every worktree
 * POST   /api/hench/runs/:id/mark-stuck   — mark a stuck run as failed
 * POST   /api/hench/runs/reconcile        — end orphaned runs in every worktree
 *                                            ({ dryRun, includeUnknown, runIds })
 * GET    /api/hench/runs/:id/log          — run log from a byte cursor (?from=N); any worktree
 * GET    /api/hench/runs/:id/events       — progress events after a seq cursor (?after=N); any worktree
 * GET    /api/hench/task-usage            — incremental per-task token usage aggregation
 * GET    /api/hench/estimates             — median time, tokens and cost of a recent run, per tier (every worktree)
 * GET    /api/hench/audit                 — audit info for active tasks (PIDs, resource usage)
 * GET    /api/hench/metrics              — concurrent execution metrics and resource utilization
 * GET    /api/hench/metrics/snapshots    — time-series execution metrics snapshots
 * GET    /api/hench/memory               — system memory, per-process memory, and resource health
 * GET    /api/hench/memory/history        — per-process memory history (all tracked processes)
 * GET    /api/hench/memory/history/:taskId — memory history for a specific task
 * GET    /api/hench/memory/leaks          — leak detection summary for all active processes
 * GET    /api/hench/concurrency           — concurrent execution count, limits, and queue status
 * POST   /api/hench/execute/:taskId/terminate — terminate a running task (a terminal-started
 *                                            run is stopped by its recorded pid); for a run
 *                                            paused for an update, forget it
 * POST   /api/hench/execute/held/take    — the hub: offer each run paused for an update until it is acknowledged
 * POST   /api/hench/execute/held/ack     — the hub: these held runs are queued
 * POST   /api/hench/execute/held/restore — the hub, after a restart: record the held runs it took
 *                                           from this server's predecessor
 * GET    /api/hench/config                — current workflow configuration with field metadata
 * PUT    /api/hench/config                — update workflow configuration (partial or full)
 * POST   /api/hench/config/accept         — take n-dx's own config as reviewed, without a run
 *                                            (`ndx config accept`; 409 while a run is active);
 *                                            { token } binds it to what was shown
 * GET    /api/hench/config/changes        — what changed in it since the last run, and that token
 * GET    /api/hench/templates             — list all workflow templates (built-in + user)
 * GET    /api/hench/templates/:id         — get template details
 * POST   /api/hench/templates             — create/update a user-defined template
 * POST   /api/hench/templates/:id/apply   — apply a template to current config
 * DELETE /api/hench/templates/:id         — delete a user-defined template
 * GET    /api/hench/prep/:taskId, POST …/preview, GET /api/hench/ready — see routes-hench-prep.ts
 * POST   /api/hench/execute               — trigger Hench run for a specific task
 *                                            ({ taskId, options?, saveRun? }; options per
 *                                            src/shared/run-options.ts; saveRun {run, version}
 *                                            is saved on the task after every gate passes,
 *                                            via task-run-settings.ts)
 * POST   /api/hench/execute/check         — the same request's verdict without starting it
 *                                            (always 200: { ok } or { ok: false, status, error })
 * GET    /api/hench/execute/status         — get all active execution statuses
 * GET    /api/hench/execute/status/:taskId — get specific task execution status
 * GET    /api/hench/throttle              — current throttle state (paused, concurrency override, etc.)
 * PUT    /api/hench/throttle              — adjust concurrency limit override
 * POST   /api/hench/throttle/pause        — pause new task executions
 * POST   /api/hench/throttle/resume       — resume new task executions
 * POST   /api/hench/throttle/emergency-stop — terminate all running executions immediately
 */

import { readFileSync, readdirSync, writeFileSync, existsSync, realpathSync, watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { join, basename, isAbsolute, relative, resolve } from "node:path";
import { henchDirIn } from "./paths.js";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { loadavg, cpus, hostname } from "node:os";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  redactDeep,
  exec,
  spawnManaged,
  killWithFallback,
  terminateManagedTree,
  listWorktrees,
  getWorktreeRoot,
  resolveLayout,
  HENCH_LOCAL_ONLY_SETTINGS,
  isHenchLocalOnlySetting,
  writeHenchLocalSetting,
  configRunHolder,
  protectedConfigChangedSinceRun,
  protectedConfigChanges,
  protectedConfigRecordPath,
  withConfigWriteLock,
  CLI_ERROR_CODES,
  type ManagedChild,
  type GitWorktree,
} from "@n-dx/llm-client";
import type { ServerContext } from "./types.js";
import { holdableRun } from "./update-hold.js";
import { refuseWhileRestricted } from "./trust-gate.js";
import {
  isSandboxGateOutput,
  sandboxGateApplies,
  sandboxGateFor,
  sandboxGateHint,
  sandboxGateMessage,
  sandboxGateRefusal,
  writeSandboxMode,
  type SandboxGateInfo,
} from "./sandbox-gate.js";
import { readConfigSnapshot, resolveEffectiveAgentConfigFrom, resolveEffectiveHenchRexDir } from "./effective-agent-config.js";
import { commitSettingsChange } from "./settings-commit.js";
import { jsonResponse, errorResponse, readBody, readJsonBody, errorMessage, pageParams } from "./response-utils.js";
import { refuseWhileRunHoldsConfig, respondIfConfigHeld, writeOwnConfig } from "./config-write-gate.js";
import {
  CONFIG_FIELD_META,
  fieldDefaultForProject,
  validateFieldValue,
  validateConfigConstraints,
  validateProviderForVendor,
  completeConfigGroups,
  getConfigValue as getNestedValue,
  setConfigValue as setNestedValue,
  henchConfigPath,
  loadHenchConfig,
} from "./hench-config-fields.js";
import {
  handleTemplateList,
  handleTemplateGet,
  handleTemplateCreate,
  handleTemplateApply,
  handleTemplateDelete,
} from "./hench-templates.js";
// tests/e2e/hench-config-gate-contract.test.js reads this list from this
// module's dist path to pin it against hench's own.
export { STRICT_BLOCKED_PATHS } from "./hench-templates.js";
import {
  readSystemMemory,
  warmSystemMemory,
  type MemoryStatus,
  type ProcessMemoryEntry,
} from "./memory-status.js";
// The memory readers the Live routes and the memory tests import from here.
export {
  readSystemMemory,
  systemMemoryFrom,
  setAvailableMemoryReaderForTests,
  warmSystemMemory,
  type MemoryHealthLevel,
  type MemoryStatus,
} from "./memory-status.js";
import { resolveActiveVendor } from "./routes-llm.js";
import type { WebSocketBroadcaster } from "./websocket.js";
import { IncrementalTaskUsageAggregator } from "./task-usage.js";
import type { ItemTokenTuple, ItemRunTokens, RunSettings } from "./rex-gateway.js";
import {
  collectAllIds,
  aggregateItemTokenUsage,
  aggregateItemDurations,
  openClaimsStore,
  resolveClaimHolder,
  checkTreeConformance,
  resolveStore,
  PRD_TREE_DIRNAME,
  walkTree,
  estimateCostFromTotals,
  prdLayout,
  rexDirHoldsPrd,
} from "./rex-gateway.js";
import { summarizeEstimates, type EstimateRun } from "./run-estimates.js";
import type { V2Tree } from "./rex-gateway.js";
import { runsAsOneTask, unitRefusal } from "./runnable-units.js";
import { runnableRowText, withPlannedRowText } from "./runnable-row.js";
import { stepHooks } from "./step-hooks.js";
import { worktreeRemovalInProgress } from "./worktree-removal-guard.js";
import type {
  PRDItem,
  PRDDocument,
  ItemTokenTotals,
  ItemDurationTotals,
} from "./rex-gateway.js";
import { loadPRDSync, refreshPRDCache, shortTitleField, shownTitle } from "./prd-io.js";
import { resolveNdxBin } from "./routes-commands.js";
import { readCliName } from "./cli-name.js";
import { appendLog } from "./routes-rex/rex-route-helpers.js";
import { ProcessMemoryTracker } from "./process-memory-tracker.js";
import { ConcurrentExecutionMetrics } from "./concurrent-execution-metrics.js";
import {
  isValidRunId,
  readEventsAfter,
  readLogChunk,
  resolveRunEventsFile,
  resolveRunLogFile,
  watchRunTail,
  type LocatedRun,
} from "./run-tail.js";
import { isPidAlive, isRunStale } from "./run-staleness.js";
import {
  collectLiveLocks,
  judgeRunLiveness,
  livenessInputOf,
  locksDirOf,
  summarizeLiveness,
  type RunLiveness,
} from "./run-liveness.js";
import { endedRunRecord, MARK_STUCK_REASON, writeRunFileAtomic } from "./run-end.js";
import { validateRunOptions, writeContextNotesFile } from "./run-options.js";
import { checkSaveRunRequest, runConflictBody, savedRunVersion, writeTaskRun } from "./task-run-settings.js";
import type { SaveRunRequest } from "./task-run-settings.js";
import { readDiagnosis, type RunDiagnosisSummary } from "./run-diagnosis.js";
import { resetsDeferred, workCommandArgs, checkRunMode, itemTypeOf, MAX_DASHBOARD_ITERATIONS, MIN_DASHBOARD_ITERATIONS, type QueuePlan, type RunOptions, type RunMode } from "../shared/index.js";

const HENCH_PREFIX = "/api/hench/";

/**
 * Per-project aggregator singletons. Keyed by runsDir so each project
 * gets its own incremental cache that persists across requests.
 */
const aggregatorCache = new Map<string, IncrementalTaskUsageAggregator>();

export function getAggregator(runsDir: string): IncrementalTaskUsageAggregator {
  let aggregator = aggregatorCache.get(runsDir);
  if (!aggregator) {
    aggregator = new IncrementalTaskUsageAggregator(runsDir);
    aggregatorCache.set(runsDir, aggregator);
  }
  return aggregator;
}

/**
 * Per-workspace execution state — the memory tracker, execution metrics and
 * active-execution map that used to be process-wide singletons.
 *
 * Keyed by the workspace's runs directory (`<projectDir>/.hench/runs`), which
 * every handler already has in hand as `rc.runsDir` or derives from its
 * context, so a task started from worktree A neither blocks nor reports in
 * worktree B. Process-wide sweeps (shutdown, the memory monitor) iterate
 * every workspace.
 */
interface HenchWorkspaceState {
  /** Active task executions, keyed by task id — prevents concurrent runs on one task. */
  activeExecutions: Map<string, ActiveExecution>;
  /**
   * Task ids an execute request is between its checks and its spawn. Taken
   * synchronously before the first await, so a second request for the same
   * task cannot pass the checks while the first is still awaiting them.
   */
  startingTasks: Set<string>;
  /** Per-process RSS samples for historical data and leak detection. */
  processMemoryTracker: ProcessMemoryTracker;
  /** Time-series snapshots of concurrent process counts and per-task resource metrics. */
  executionMetrics: ConcurrentExecutionMetrics;
  /** Runs that stopped between tasks for an update hold, by the task they started on. */
  heldExecutions: Map<string, HeldExecution>;
}

/**
 * A dashboard run that stopped between tasks for the hub's update hold, kept
 * until it resumes or the operator stops it. The hub is offered it
 * (`POST /api/hench/execute/held/take`) until it acknowledges it
 * (`POST /api/hench/execute/held/ack`), and queues {@link HeldExecution.request}
 * at the head of its queue; the replayed execute carries `resume: true`.
 */
interface HeldExecution {
  /** What the run views show: status `held`. */
  state: TaskExecutionStatus;
  /** What the hub queues: the original options, mode and queue boundary, with what is left. */
  request: HeldRunRequest;
  /** The hub has it queued: not offered again, and not counted as waiting for it. */
  acknowledged: boolean;
}

/** One held run as the hub is offered it. */
interface HeldRunRequest {
  /** Stable across offers, so a repeated delivery is recognised and acknowledged by id. */
  heldId: string;
  workspace: string | null;
  taskId: string;
  options: RunOptions;
  mode: RunMode;
  iterations?: number;
  /** The run was confined to the planned queue (`--queue-only`) and resumes confined. */
  queueOnly?: true;
}

/**
 * How a held run resumes: a loop as a loop, a fixed count with what is left
 * (one left is a single run, which `iterations` cannot express).
 */
function resumeMode(remaining: number | null): { mode: RunMode; iterations?: number } {
  if (remaining === null) return { mode: "loop" };
  return remaining >= MIN_DASHBOARD_ITERATIONS ? { mode: "iterations", iterations: remaining } : { mode: "single" };
}

/**
 * A run's held-for-update outcome as its own request allows it. A single run
 * has nothing after its task, so it never holds; a loop resumes as a loop; a
 * fixed count never resumes with more than it asked for, and with none left
 * it is done.
 */
export function heldOutcomeFor(
  outcome: { remaining: number | null } | null,
  mode: RunMode,
  iterations: number | undefined,
): { remaining: number | null } | null {
  if (!outcome || mode === "single") return null;
  if (mode === "loop") return { remaining: null };
  const asked = iterations ?? MIN_DASHBOARD_ITERATIONS;
  const remaining = Math.min(outcome.remaining ?? asked, asked);
  return remaining >= 1 ? { remaining } : null;
}

/**
 * This server process, as `held/take` and a refused resume name it. Held runs
 * live in memory only, so a hub that sees the id change knows a restart lost
 * them, rather than reading their absence as the operator's Stop.
 */
export const SERVER_INSTANCE_ID = randomUUID();

/** What `POST /api/hench/execute/held/take` answers. */
export interface HeldOffer {
  /** {@link SERVER_INSTANCE_ID}. */
  instance: string;
  /** Held runs the hub has not acknowledged, offered again on every take until it does. */
  held: HeldRunRequest[];
  /**
   * Every held run this server still records, acknowledged or not. The hub
   * forgets a queued resume not listed here, as the operator stopped it —
   * unless `instance` changed, when a restart lost it.
   */
  holding: Array<Pick<HeldRunRequest, "workspace" | "taskId">>;
}

/**
 * Offer the hub every held run it has not acknowledged, from every workspace.
 * Nothing is marked here: a response lost on the way leaves the run offered
 * again on the next take, under the same `heldId`. It stays recorded, and
 * shown as paused, until it resumes or the operator stops it.
 */
export function offerHeldExecutions(): HeldOffer {
  const offer: HeldOffer = { instance: SERVER_INSTANCE_ID, held: [], holding: [] };
  for (const state of workspaceStates.values()) {
    for (const held of state.heldExecutions.values()) {
      offer.holding.push({ workspace: held.request.workspace, taskId: held.request.taskId });
      if (!held.acknowledged) offer.held.push(held.request);
    }
  }
  return offer;
}

/**
 * The hub has queued these held runs (`POST /api/hench/execute/held/ack`).
 * Idempotent; an id no longer held (resumed or stopped since) is ignored.
 * @returns how many were newly acknowledged.
 */
export function acknowledgeHeldExecutions(ids: readonly string[]): number {
  const wanted = new Set(ids);
  let count = 0;
  for (const state of workspaceStates.values()) {
    for (const held of state.heldExecutions.values()) {
      if (held.acknowledged || !wanted.has(held.request.heldId)) continue;
      held.acknowledged = true;
      count++;
    }
  }
  return count;
}

/**
 * Held runs the hub has not acknowledged yet, across every workspace. Such a
 * run has exited, so it is not live, and it may not be in the hub's queue
 * either: the hub's live-work must not read quiet while any is here
 * (`pausedRuns`).
 */
export function untakenHeldExecutions(): number {
  let total = 0;
  for (const state of workspaceStates.values()) {
    for (const held of state.heldExecutions.values()) if (!held.acknowledged) total++;
  }
  return total;
}

/** POST /api/hench/execute/held/ack `{ ids: string[] }` — the hub has queued these held runs. */
async function handleAckHeld(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const body = await readJsonBody(req, res);
  if (!body) return true;
  const ids = body.ids;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) {
    errorResponse(res, 400, "ids must be a list of held run ids");
    return true;
  }
  jsonResponse(res, 200, { acknowledged: acknowledgeHeldExecutions(ids as string[]) });
  return true;
}

/**
 * POST /api/hench/execute/held/restore `{ held: [{ taskId, heldId?, options?, mode?, iterations?, queueOnly? }] }`
 * — the hub, after a restart: the held runs its predecessor took from this
 * workspace's previous server, which kept them only in memory. Recorded as
 * held and already taken (the hub has them queued), so the run views show
 * them paused, Stop removes them, and the hub's replay resumes them through
 * {@link judgeResume} with the checks every run faces. A task already running
 * or held here is left as it is. Only the hub calls it: the proxy refuses the
 * path from anyone else.
 */
async function handleRestoreHeld(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast: WebSocketBroadcaster | undefined,
): Promise<boolean> {
  const body = await readJsonBody(req, res);
  if (!body) return true;
  const list = body.held;
  if (!Array.isArray(list)) {
    errorResponse(res, 400, "held must be a list of runs");
    return true;
  }
  const restored: HeldExecution[] = [];
  for (const raw of list as Array<Record<string, unknown> | null>) {
    const taskId = raw?.taskId;
    if (typeof taskId !== "string" || !taskId) {
      errorResponse(res, 400, "Each held run needs a taskId");
      return true;
    }
    const options = await validateRunOptions(ctx.projectDir, raw!.options);
    if (!options.ok) {
      errorResponse(res, 400, `${taskId}: ${options.error}`);
      return true;
    }
    const mode = checkRunMode(raw!);
    if (!mode.ok) {
      errorResponse(res, 400, `${taskId}: ${mode.error}`);
      return true;
    }
    if (raw!.queueOnly !== undefined && typeof raw!.queueOnly !== "boolean") {
      errorResponse(res, 400, `${taskId}: queueOnly must be true or false`);
      return true;
    }
    const heldId = typeof raw!.heldId === "string" && raw!.heldId ? raw!.heldId : randomUUID();
    const remaining = mode.mode === "loop" ? null : mode.mode === "iterations" ? mode.iterations ?? null : 1;
    const now = new Date().toISOString();
    restored.push({
      state: {
        taskId,
        taskTitle: heldTaskTitle(ctx, taskId),
        runId: `held-${Date.now().toString(36)}`,
        status: "held",
        startedAt: now,
        finishedAt: now,
        remaining,
        ...(mode.mode !== "single" ? { mode: mode.mode } : {}),
        ...(mode.iterations !== undefined ? { iterations: mode.iterations } : {}),
      },
      request: {
        heldId,
        workspace: ctx.workspace ?? null,
        taskId,
        options: options.options,
        mode: mode.mode,
        ...(mode.iterations !== undefined ? { iterations: mode.iterations } : {}),
        ...(raw!.queueOnly === true ? { queueOnly: true as const } : {}),
      },
      acknowledged: true,
    });
  }
  const { heldExecutions, activeExecutions } = stateForCtx(ctx);
  let count = 0;
  for (const held of restored) {
    const { taskId } = held.request;
    if (heldExecutions.has(taskId) || activeExecutions.has(taskId)) continue;
    heldExecutions.set(taskId, held);
    broadcastExecState(broadcast, { ...held.state });
    count++;
  }
  jsonResponse(res, 200, { restored: count });
  return true;
}

/** A held run's task title for the run views, or its id when the PRD cannot say. */
function heldTaskTitle(ctx: ServerContext, taskId: string): string {
  const items = loadPRDForExecute(ctx)?.items as Array<Record<string, unknown>> | undefined;
  const task = items ? findPRDItem(items, taskId) : null;
  return typeof task?.title === "string" ? task.title : taskId;
}

/** Runs of the workspace served from `projectDir` paused for an update, as the run views show them. */
export function heldExecutionsFor(projectDir: string): TaskExecutionStatus[] {
  const state = workspaceStates.get(runsDirOf({ projectDir }));
  return state ? Array.from(state.heldExecutions.values(), (held) => ({ ...held.state })) : [];
}

const workspaceStates = new Map<string, HenchWorkspaceState>();

function stateFor(runsDir: string): HenchWorkspaceState {
  let state = workspaceStates.get(runsDir);
  if (!state) {
    state = {
      heldExecutions: new Map(),
      activeExecutions: new Map(),
      startingTasks: new Set(),
      processMemoryTracker: new ProcessMemoryTracker(),
      executionMetrics: new ConcurrentExecutionMetrics(),
    };
    workspaceStates.set(runsDir, state);
  }
  return state;
}

function runsDirOf(ctx: Pick<ServerContext, "projectDir">): string {
  return join(henchDirIn(ctx.projectDir), "runs");
}

function stateForCtx(ctx: ServerContext): HenchWorkspaceState {
  return stateFor(runsDirOf(ctx));
}

/** Minimal run shape for listing (avoids loading full toolCalls/transcript). */
interface RunSummary {
  id: string;
  taskId: string;
  taskTitle: string;
  /** The task's short title in the PRD today; absent when it has none or the PRD no longer holds the task. */
  taskShortTitle?: string;
  startedAt: string;
  finishedAt?: string;
  lastActivityAt?: string;
  status: string;
  turns: number;
  summary?: string;
  error?: string;
  model: string;
  tokenUsage: { input: number; output: number; cacheCreationInput?: number; cacheReadInput?: number };
  structuredSummary?: {
    counts?: {
      filesRead: number;
      filesChanged: number;
      commandsExecuted: number;
      testsRun: number;
      toolCallsTotal: number;
    };
  };
  /** Vendor active for this run (e.g. "claude", "codex"). */
  vendor?: string;
  /** Token diagnostic status: complete, partial, or unavailable. */
  tokenDiagnosticStatus?: "complete" | "partial" | "unavailable";
  /** Invocation context: "cli" for CLI, "api" for HTTP/MCP. */
  invocationContext?: "cli" | "api";
  /**
   * The run classifier's verdict, copied from the run file as hench wrote it
   * (`RunRecord.diagnosis`). Absent on completed runs and older records.
   * Read from the file like every other field here: web never imports hench.
   */
  diagnosis?: RunDiagnosisSummary;
  /**
   * Tier of the model the run actually used (`RunRecord.weight`): "light",
   * "standard", "heavy" or "custom". Absent on older records.
   */
  weight?: string;
  /**
   * The test gate's verdict (`RunRecord.testGate`): "passed" or "failed" when
   * the suite ran, absent when it did not run (skipped, could not launch) or
   * the record has no gate result.
   */
  gate?: "passed" | "failed";
  /**
   * The worktree whose `.hench/runs/` this run was read from. Present only
   * for `?scope=repo` responses; the default (served-directory) listing is
   * unchanged and carries no worktree field.
   */
  worktree?: RunWorktree;
}

/** Where a run file lives, for a dashboard serving one worktree of a repository. */
export interface RunWorktree {
  /** Directory basename — short enough for a chip. */
  name: string;
  /** Realpath-resolved absolute path of the worktree root. */
  path: string;
  /** Checked-out branch, or null when detached or bare. */
  branch: string | null;
}

/** Impact descriptions keyed by field path. */
function getImpact(path: string, value: unknown): string {
  switch (path) {
    case "provider":
      return value === "cli"
        ? "Agent will use Claude Code CLI (tool-use mode, filesystem access)"
        : "Agent will call Anthropic API directly (requires API key)";
    case "model":
      return `Agent will use model "${value}" for task execution`;
    case "maxTurns": {
      const n = Number(value);
      return `Agent will stop after ${n} turns (${n <= 10 ? "short" : n <= 30 ? "medium" : "long"} runs)`;
    }
    case "maxTokens":
      return `Each API response limited to ${Number(value).toLocaleString()} tokens`;
    case "tokenBudget":
      return Number(value) === 0
        ? "No token limit per run (unlimited)"
        : `Run will stop after ${Number(value).toLocaleString()} total tokens`;
    case "loopPauseMs":
      return `${Number(value) / 1000}s pause between consecutive task runs`;
    case "maxFailedAttempts":
      return `Tasks will be skipped as stuck after ${value} consecutive failures`;
    case "retry.maxRetries":
      return `Transient errors will be retried up to ${value} times`;
    case "retry.baseDelayMs":
      return `First retry after ${Number(value) / 1000}s, then exponential backoff`;
    case "retry.maxDelayMs":
      return `Retry delay capped at ${Number(value) / 1000}s`;
    case "guard.commandTimeout":
      return `Commands will be killed after ${Number(value) / 1000}s`;
    case "guard.maxFileSize":
      return `Agent limited to writing files under ${(Number(value) / 1024 / 1024).toFixed(1)}MB`;
    case "guard.blockedPaths":
      return `Agent blocked from ${(value as string[]).length} path patterns`;
    case "guard.allowedCommands":
      return `Agent can execute: ${(value as string[]).join(", ")}`;
    default:
      return "";
  }
}

/**
 * The `HENCH_LOCAL_ONLY_SETTINGS` keys the user set in `.n-dx.local.json`.
 * The settings page writes them there (see {@link handleConfigUpdate}), so it
 * must read them back from there too.
 */
function localHenchSettings(projectDir: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(resolveLayout(projectDir).localConfigFile, "utf-8"));
  } catch {
    // Absent or unreadable: the user set nothing locally.
    return {};
  }
  const hench = parsed && typeof parsed === "object" ? (parsed as { hench?: unknown }).hench : undefined;
  if (!hench || typeof hench !== "object" || Array.isArray(hench)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(hench)) {
    if (isHenchLocalOnlySetting(key)) out[key] = value;
  }
  return out;
}

/** Read a single run file, returning the full parsed JSON or null on error. */
function loadRunFile(runsDir: string, id: string): Record<string, unknown> | null {
  try {
    const raw = readFileSync(join(runsDir, `${id}.json`), "utf-8");
    // Records written before hench scrubbed them at save time may still hold
    // a secret a tool printed; scrub on the way out as well.
    return redactDeep(JSON.parse(raw) as Record<string, unknown>);
  } catch {
    return null;
  }
}

/** Strip heavy fields to produce a lightweight summary for list views. */
function toRunSummary(run: Record<string, unknown>): RunSummary {
  const structured = run.structuredSummary as Record<string, unknown> | undefined;
  const diagnostics = run.diagnostics as Record<string, unknown> | undefined;
  return {
    id: run.id as string,
    taskId: run.taskId as string,
    taskTitle: run.taskTitle as string,
    startedAt: run.startedAt as string,
    finishedAt: run.finishedAt as string | undefined,
    lastActivityAt: run.lastActivityAt as string | undefined,
    status: run.status as string,
    turns: run.turns as number,
    summary: run.summary as string | undefined,
    error: run.error as string | undefined,
    model: run.model as string,
    tokenUsage: (run.tokenUsage ?? { input: 0, output: 0 }) as RunSummary["tokenUsage"],
    structuredSummary: structured
      ? { counts: structured.counts as RunSummary["structuredSummary"] extends { counts?: infer C } ? C : never }
      : undefined,
    vendor: diagnostics?.vendor as string | undefined,
    tokenDiagnosticStatus: diagnostics?.tokenDiagnosticStatus as RunSummary["tokenDiagnosticStatus"],
    invocationContext: run.invocationContext as RunSummary["invocationContext"],
    diagnosis: readDiagnosis(run.diagnosis),
    weight: typeof run.weight === "string" ? run.weight : undefined,
    gate: readGateVerdict(run.testGate),
  };
}

/**
 * A verdict only when the gate executed: `ran: false` means skipped or
 * inconclusive, and its `passed` is meaningless (see `TestGateResult`).
 */
function readGateVerdict(raw: unknown): RunSummary["gate"] {
  if (typeof raw !== "object" || raw === null) return undefined;
  const gate = raw as { ran?: unknown; passed?: unknown };
  if (gate.ran !== true || typeof gate.passed !== "boolean") return undefined;
  return gate.passed ? "passed" : "failed";
}

// ── Repo-scope runs (worktree aggregation) ──────────────────────────────────
// `GET /api/hench/runs?scope=repo` merges every worktree's `.hench/runs/`.
// The default scope stays the served directory so existing callers see no
// change; only the viewer's Runs view opts in.

/** One worktree's runs directory, with the annotation its runs will carry. */
interface WorktreeRunsSource {
  /** The served project's directory in this worktree: its root, or the same subdirectory as the served one. */
  root: string;
  runsDir: string;
  worktree: RunWorktree;
  /** The worktree this server serves — its runs dir is already watched by start.ts. */
  served: boolean;
}

/**
 * Every worktree of the served repository as a runs source. Empty outside a
 * git repository, in which case callers fall back to the served directory.
 */
async function resolveRunSources(ctx: ServerContext): Promise<WorktreeRunsSource[]> {
  const worktrees = await listWorktrees(ctx.projectDir);
  if (worktrees.length === 0) return [];
  const servedRoot = getWorktreeRoot(ctx.projectDir);
  // A project initialised in a subdirectory of its repository (repo/app) keeps
  // its `.hench` there, in every worktree: apply the same offset to each.
  const offset = servedRoot === null ? "" : projectOffset(servedRoot, ctx.projectDir);
  return worktrees
    .filter((wt) => !wt.bare)
    .map((wt) => {
      const root = offset ? join(wt.path, offset) : wt.path;
      return {
        root,
        runsDir: join(resolveLayout(root).henchDir, "runs"),
        worktree: { name: basename(wt.path), path: wt.path, branch: wt.branch },
        served: servedRoot !== null && wt.path === servedRoot,
      };
    });
}

/**
 * `projectDir` relative to its worktree root, `""` at the root. git reports
 * the root realpath'd, so the project directory is too before comparing.
 */
function projectOffset(worktreeRoot: string, projectDir: string): string {
  let canonical = projectDir;
  try {
    canonical = realpathSync.native(projectDir);
  } catch {
    // An unreadable directory compares as given.
  }
  const offset = relative(worktreeRoot, canonical);
  return offset.startsWith("..") || isAbsolute(offset) ? "" : offset;
}

/**
 * Lazily registered `fs.watch` per non-served worktree runs directory, so a
 * run written in another worktree fires `hench:run-changed` exactly as one in
 * the served directory does (start.ts's registerHenchWatcher covers that one).
 *
 * Lazy — registered on the first request that sees the directory, from
 * either `?scope=repo` here or `GET /api/worktrees` (the Sessions tray) —
 * rather than at startup, because worktrees and their `.hench/runs/` come
 * and go while the server is up. Each poll re-checks, so a worktree added
 * later is picked up without a restart. Idempotent per directory: whichever
 * route registers first owns the watcher, so both must pass the same
 * `onStatusInvalidate`.
 */
const worktreeRunWatchers = new Map<string, FSWatcher>();
const WORKTREE_WATCH_DEBOUNCE_MS = 500;

/**
 * How a watcher is made. Injectable so the lifecycle tests can count opens
 * and closes without racing real fs.watch handles; production never sets it.
 */
type WorktreeWatchFactory = (dir: string, listener: (eventType: string, filename: string | Buffer | null) => void) => FSWatcher;
let worktreeWatchFactory: WorktreeWatchFactory = watch as WorktreeWatchFactory;

/** Test seam — pass null to restore the real fs.watch. */
export function setWorktreeRunWatchFactory(factory: WorktreeWatchFactory | null): void {
  worktreeWatchFactory = factory ?? (watch as WorktreeWatchFactory);
}

export function ensureWorktreeRunWatcher(
  runsDir: string,
  broadcast: WebSocketBroadcaster | undefined,
  onStatusInvalidate: (() => void) | undefined,
): void {
  if (worktreeRunWatchers.has(runsDir) || !existsSync(runsDir)) return;

  let timer: ReturnType<typeof setTimeout> | null = null;
  const fire = (): void => {
    timer = null;
    onStatusInvalidate?.();
    broadcast?.({ type: "hench:run-changed", timestamp: new Date().toISOString() });
  };

  try {
    const watcher = worktreeWatchFactory(runsDir, (_eventType, filename) => {
      if (!filename || !String(filename).endsWith(".json")) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(fire, WORKTREE_WATCH_DEBOUNCE_MS);
    });
    // A watcher on a directory that disappears (worktree removed) errors
    // rather than closing; drop it so the next poll can re-register.
    watcher.on("error", () => {
      watcher.close();
      worktreeRunWatchers.delete(runsDir);
    });
    worktreeRunWatchers.set(runsDir, watcher);
  } catch {
    // fs.watch unavailable here — polling still works, just without the push.
  }
}

/**
 * Close every watcher whose runs directory is not in `liveRunsDirs`.
 *
 * Called by the /api/worktrees refresh with the runs dirs of the worktrees
 * `git worktree list` currently reports: a removed worktree's watcher is
 * closed on the next refresh instead of accumulating for the life of the
 * server (the error-event cleanup above only fires if the OS reports the
 * vanished directory, which not every platform does). A worktree that comes
 * back re-registers through the same lazy {@link ensureWorktreeRunWatcher}.
 */
export function pruneWorktreeRunWatchers(liveRunsDirs: ReadonlySet<string>): void {
  for (const [runsDir, watcher] of worktreeRunWatchers) {
    if (liveRunsDirs.has(runsDir)) continue;
    watcher.close();
    worktreeRunWatchers.delete(runsDir);
  }
}

/** Close every lazily registered worktree watcher. Called on server shutdown and by tests. */
export function closeWorktreeRunWatchers(): void {
  for (const watcher of worktreeRunWatchers.values()) watcher.close();
  worktreeRunWatchers.clear();
}

interface RunsListQuery {
  limit: number;
  offset: number;
  filterTaskId: string | null;
}

/** Every PRD item's short title by id, for items that have one. Empty when the PRD cannot be read. */
function shortTitlesById(rexDir: string): Map<string, string> {
  const short = new Map<string, string>();
  const items = (loadPRDSync(rexDir) as { items?: PRDItem[] } | null)?.items;
  if (!items) return short;
  for (const { item } of walkTree(items)) {
    const { shortTitle } = shortTitleField(item);
    if (shortTitle) short.set(item.id, shortTitle);
  }
  return short;
}

/** The summaries with each run's task named by its short title, where the PRD has one. */
function withTaskShortTitles(summaries: RunSummary[], rexDir: string): RunSummary[] {
  if (summaries.length === 0) return summaries;
  const short = shortTitlesById(rexDir);
  if (short.size === 0) return summaries;
  return summaries.map((run) => {
    const taskShortTitle = short.get(run.taskId);
    return taskShortTitle ? { ...run, taskShortTitle } : run;
  });
}

/** One run record (the detail routes) with its task's short title, where the PRD has one. */
function withTaskShortTitle(run: Record<string, unknown>, rexDir: string): Record<string, unknown> {
  const taskShortTitle = typeof run.taskId === "string" ? shortTitlesById(rexDir).get(run.taskId) : undefined;
  return taskShortTitle ? { ...run, taskShortTitle } : run;
}

/** Read every run summary in one runs directory (missing directory is empty). */
function loadRunSummaries(runsDir: string, filterTaskId: string | null): RunSummary[] {
  let files: string[];
  try {
    files = readdirSync(runsDir);
  } catch {
    return [];
  }
  const summaries: RunSummary[] = [];
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    const run = loadRunFile(runsDir, file.replace(/\.json$/, ""));
    if (!run || !run.id || !run.startedAt) continue;
    if (filterTaskId && run.taskId !== filterTaskId) continue;
    summaries.push(toRunSummary(run));
  }
  return summaries;
}

/**
 * GET /api/hench/runs?scope=repo — runs from every worktree, newest first,
 * each annotated with its worktree. Pagination applies to the merged list.
 */
async function handleRunsRepoScope(rc: RouteContext, query: RunsListQuery): Promise<boolean> {
  const sources = await resolveRunSources(rc.ctx);
  if (sources.length === 0) {
    // Not a repository: the served directory is the only source, unannotated.
    const summaries = loadRunSummaries(rc.runsDir, query.filterTaskId);
    summaries.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    jsonResponse(rc.res, 200, { runs: withTaskShortTitles(paginate(summaries, query), rc.ctx.rexDir), total: summaries.length });
    return true;
  }

  const merged: RunSummary[] = [];
  for (const source of sources) {
    if (!source.served) ensureWorktreeRunWatcher(source.runsDir, rc.broadcast, rc.onStatusInvalidate);
    for (const summary of loadRunSummaries(source.runsDir, query.filterTaskId)) {
      merged.push({ ...summary, worktree: source.worktree });
    }
  }
  merged.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  jsonResponse(rc.res, 200, { runs: withTaskShortTitles(paginate(merged, query), rc.ctx.rexDir), total: merged.length });
  return true;
}

function paginate<T>(items: T[], query: RunsListQuery): T[] {
  if (query.limit <= 0 && query.offset <= 0) return items;
  return items.slice(query.offset, query.limit > 0 ? query.offset + query.limit : undefined);
}

/** Price a run's tokens at its model's rates; NaN when the model has none. */
function priceRun(run: EstimateRun): number {
  const billable = {
    inputTokens: run.tokenUsage.input,
    outputTokens: run.tokenUsage.output,
    cacheCreationTokens: run.tokenUsage.cacheCreationInput ?? 0,
    cacheReadTokens: run.tokenUsage.cacheReadInput ?? 0,
  };
  try {
    return estimateCostFromTotals(billable, { [run.model || "unknown"]: billable }).totalRaw;
  } catch {
    return Number.NaN;
  }
}

/**
 * GET /api/hench/estimates — what a run typically takes: the median wall time,
 * tokens and cost of the finished runs in every worktree over the last 30 days,
 * overall and per tier (`run-estimates.ts`).
 */
async function handleRunEstimates(rc: RouteContext): Promise<boolean> {
  const sources = await resolveRunSources(rc.ctx);
  const runs: RunSummary[] = sources.length === 0
    ? loadRunSummaries(rc.runsDir, null)
    : sources.flatMap((source) => loadRunSummaries(source.runsDir, null));
  jsonResponse(rc.res, 200, summarizeEstimates(runs, priceRun));
  return true;
}

/** GET /api/hench/runs/:id?scope=repo — find the run in whichever worktree holds it. */
async function handleRunDetailRepoScope(rc: RouteContext, runId: string): Promise<boolean> {
  const sources = await resolveRunSources(rc.ctx);
  const candidates = sources.length > 0
    ? sources
    : [{ runsDir: rc.runsDir, worktree: null as RunWorktree | null }];
  for (const source of candidates) {
    const run = loadRunFile(source.runsDir, runId);
    if (run) {
      const named = withTaskShortTitle(run, rc.ctx.rexDir);
      jsonResponse(rc.res, 200, source.worktree ? { ...named, worktree: source.worktree } : named);
      return true;
    }
  }
  errorResponse(rc.res, 404, `Run "${runId}" not found`);
  return true;
}

// ── Run tail (log + events) ─────────────────────────────────────────────────
// `GET /api/hench/runs/:id/log?from=` and `/events?after=`. The run may live in
// any worktree of the served repository; see run-tail.ts for confinement,
// cursors and the watch lease behind `hench:run-appended` frames.

/** `git worktree list` per served directory, briefly cached: clients tail about once a second. */
const tailSourcesCache = new Map<string, { at: number; sources: Promise<WorktreeRunsSource[]> }>();
const TAIL_SOURCES_TTL_MS = 5_000;

function tailRunSources(ctx: ServerContext): Promise<WorktreeRunsSource[]> {
  const cached = tailSourcesCache.get(ctx.projectDir);
  if (cached && Date.now() - cached.at < TAIL_SOURCES_TTL_MS) return cached.sources;
  const sources = resolveRunSources(ctx);
  tailSourcesCache.set(ctx.projectDir, { at: Date.now(), sources });
  return sources;
}

function samePath(a: string, b: string): boolean {
  try {
    return realpathSync.native(a) === realpathSync.native(b);
  } catch {
    return a === b;
  }
}

/**
 * Find a run for tailing: the served directory first, then every worktree.
 * Returns the registered worktree roots alongside, since confinement needs
 * them. Null when the run is unknown or belongs to no registered worktree.
 */
async function locateRunForTail(
  rc: RouteContext,
  runId: string,
): Promise<{ located: LocatedRun; roots: string[] } | null> {
  if (!isValidRunId(runId)) return null;
  const sources = await tailRunSources(rc.ctx);
  const roots = sources.length > 0 ? sources.map((s) => s.worktree.path) : [rc.ctx.projectDir];
  const candidates = [
    { runsDir: rc.runsDir, root: rc.ctx.projectDir },
    ...sources.map((s) => ({ runsDir: s.runsDir, root: s.worktree.path })),
  ];
  for (const { runsDir, root } of candidates) {
    const run = loadRunFile(runsDir, runId);
    if (!run) continue;
    const claimed = typeof run.worktreeRoot === "string" ? [run.worktreeRoot, root] : [root];
    const worktreeRoot = claimed.map((c) => roots.find((r) => samePath(r, c))).find((r) => r !== undefined);
    if (!worktreeRoot) return null;
    return { located: { run, runsDir, worktreeRoot }, roots };
  }
  return null;
}

/** Non-negative integer query parameter, or 0. */
function cursorParam(rc: RouteContext, name: string): number {
  if (rc.qIdx === -1) return 0;
  const raw = new URLSearchParams(rc.fullPath.slice(rc.qIdx)).get(name);
  const value = raw === null ? 0 : Number.parseInt(raw, 10);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Take or renew the watch lease on a running run, so appends are announced. */
function watchIfRunning(rc: RouteContext, runId: string, located: LocatedRun, roots: string[]): void {
  if (!rc.broadcast || located.run.status !== "running") return;
  const events = resolveRunEventsFile(located, roots);
  watchRunTail({
    key: `${rc.ctx.workspace ?? ""}\u0000${located.runsDir}\u0000${runId}`,
    runId,
    logPath: resolveRunLogFile(located, roots)?.path,
    eventsPath: events.kind === "file" ? events.path : null,
    broadcast: rc.broadcast,
  });
}

/** GET /api/hench/runs/:id/log?from=<byte offset> */
async function handleRunLogTail(rc: RouteContext, runId: string): Promise<boolean> {
  const found = await locateRunForTail(rc, runId);
  const file = found ? resolveRunLogFile(found.located, found.roots) : null;
  if (!found || !file) {
    errorResponse(rc.res, 404, `Log for run "${runId}" not found`);
    return true;
  }
  const status = found.located.run.status;
  const chunk = readLogChunk(file.path, cursorParam(rc, "from"), undefined, { final: status !== "running" });
  watchIfRunning(rc, runId, found.located, found.roots);
  jsonResponse(rc.res, 200, {
    runId,
    status,
    running: status === "running",
    source: file.source,
    ...chunk,
    more: chunk.next < chunk.size,
  });
  return true;
}

/** GET /api/hench/runs/:id/events?after=<seq> */
async function handleRunEventsTail(rc: RouteContext, runId: string): Promise<boolean> {
  const found = await locateRunForTail(rc, runId);
  const file = found ? resolveRunEventsFile(found.located, found.roots) : null;
  if (!found || !file || file.kind === "refused") {
    errorResponse(rc.res, 404, `Events for run "${runId}" not found`);
    return true;
  }
  const after = cursorParam(rc, "after");
  const status = found.located.run.status;
  const base = { runId, status, running: status === "running", after };
  watchIfRunning(rc, runId, found.located, found.roots);
  if (file.kind === "absent") {
    jsonResponse(rc.res, 200, { ...base, available: false, events: [], next: after, more: false });
    return true;
  }
  const chunk = readEventsAfter(file.path, after);
  jsonResponse(rc.res, 200, {
    ...base,
    available: true,
    events: chunk.events,
    next: chunk.next,
    more: chunk.next < chunk.total,
  });
  return true;
}

// ── Sub-routers ─────────────────────────────────────────────────────────────
// Each sub-router handles a resource group under /api/hench/.
// Returns false if the path doesn't belong to its group.

/** Options for the hench route handler. */
export interface HenchRouteOptions {
  /**
   * Called after mutations that change active/stale run counts so that the
   * status sidebar reflects the latest state. Injected by start.ts to avoid
   * a direct routes-hench → routes-status import.
   */
  onStatusInvalidate?: () => void;
}

/** Parsed request context shared across sub-routers. */
interface RouteContext {
  path: string;
  fullPath: string;
  qIdx: number;
  method: string;
  req: IncomingMessage;
  res: ServerResponse;
  ctx: ServerContext;
  runsDir: string;
  broadcast?: WebSocketBroadcaster;
  onStatusInvalidate?: () => void;
}

/** Routes: task-usage, audit */
function routeUsage(rc: RouteContext): boolean | Promise<boolean> | null {
  // GET /api/hench/task-usage — incremental per-task token usage aggregation
  if (rc.path === "task-usage" && rc.method === "GET") {
    const aggregator = getAggregator(rc.runsDir);
    return aggregator.getTaskUsage().then((taskUsage) => {
      // Load the PRD once so we can both validate task IDs AND compute
      // the per-item rollup (self / descendants / total) that the tree
      // view consumes.
      const prd = loadPRDSync(rc.ctx.rexDir);
      const validIds = prd && Array.isArray(prd.items)
        ? collectAllIds(prd.items)
        : null;
      if (validIds) {
        aggregator.pruneStaleEntries(validIds);
      }
      const filteredUsage: Record<string, (typeof taskUsage)[string]> = validIds
        ? Object.fromEntries(
          Object.entries(taskUsage).filter(([id]) => validIds.has(id)),
        )
        : taskUsage;

      const rollup = prd && Array.isArray(prd.items)
        ? buildItemRollup(prd.items, aggregator.getFileContributions())
        : {};

      jsonResponse(rc.res, 200, { taskUsage: filteredUsage, rollup });
      return true as const;
    });
  }

  // GET /api/hench/audit — task execution audit info
  if (rc.path === "audit" && rc.method === "GET") {
    return handleAudit(rc.res, rc.runsDir);
  }

  return null;
}

/** Routes: metrics, metrics/snapshots, estimates */
function routeMetrics(rc: RouteContext): boolean | Promise<boolean> | null {
  if (rc.path === "estimates" && rc.method === "GET") return handleRunEstimates(rc);
  if (rc.path === "metrics/snapshots" && rc.method === "GET") {
    return handleMetricsSnapshots(rc.res, rc.runsDir);
  }
  if (rc.path === "metrics" && rc.method === "GET") {
    return handleMetrics(rc.res, rc.runsDir);
  }
  return null;
}

/** Routes: memory, memory/history, memory/history/:taskId, memory/leaks */
function routeMemory(rc: RouteContext): boolean | null {
  if (!rc.path.startsWith("memory")) return null;

  if (rc.path === "memory" && rc.method === "GET") {
    return handleMemory(rc.res);
  }
  const historyMatch = rc.path.match(/^memory\/history\/([^/?]+)$/);
  if (historyMatch && rc.method === "GET") {
    return handleMemoryHistoryByTask(historyMatch[1]!, rc.res, rc.runsDir);
  }
  if (rc.path === "memory/history" && rc.method === "GET") {
    return handleMemoryHistory(rc.res, rc.runsDir);
  }
  if (rc.path === "memory/leaks" && rc.method === "GET") {
    return handleMemoryLeaks(rc.res, rc.runsDir);
  }
  return null;
}

/** Routes: throttle (GET/PUT), throttle/pause, throttle/resume, throttle/emergency-stop */
function routeThrottle(rc: RouteContext): boolean | Promise<boolean> | null {
  if (!rc.path.startsWith("throttle")) return null;

  if (rc.path === "throttle" && rc.method === "GET") {
    return handleThrottleGet(rc.res, rc.ctx);
  }
  if (rc.path === "throttle" && rc.method === "PUT") {
    return handleThrottleUpdate(rc.req, rc.res, rc.ctx, rc.broadcast);
  }
  if (rc.path === "throttle/pause" && rc.method === "POST") {
    return handleThrottlePause(rc.res, rc.broadcast, rc.ctx);
  }
  if (rc.path === "throttle/resume" && rc.method === "POST") {
    return handleThrottleResume(rc.res, rc.broadcast, rc.ctx);
  }
  if (rc.path === "throttle/emergency-stop" && rc.method === "POST") {
    return handleEmergencyStop(rc.req, rc.res, rc.broadcast, rc.ctx, rc.onStatusInvalidate);
  }
  return null;
}

/** Routes: execute (POST), execute/status, execute/status/:taskId, execute/:taskId/terminate */
function routeExecute(rc: RouteContext): boolean | Promise<boolean> | null {
  if (!rc.path.startsWith("execute")) return null;

  const terminateMatch = rc.path.match(/^execute\/([^/?]+)\/terminate$/);
  if (terminateMatch && rc.method === "POST") {
    return handleTerminate(terminateMatch[1], rc.res, rc.runsDir, rc.broadcast, rc.onStatusInvalidate);
  }
  if (rc.path === "execute/held/take" && rc.method === "POST") {
    jsonResponse(rc.res, 200, offerHeldExecutions());
    return true;
  }
  if (rc.path === "execute/held/ack" && rc.method === "POST") {
    return handleAckHeld(rc.req, rc.res);
  }
  if (rc.path === "execute/held/restore" && rc.method === "POST") {
    return handleRestoreHeld(rc.req, rc.res, rc.ctx, rc.broadcast);
  }
  if (rc.path === "execute" && rc.method === "POST") {
    // Runs the agent under this repository's execution config (see trust-gate.ts).
    if (refuseWhileRestricted(rc.res, rc.ctx.projectDir)) return tellStepRestricted(rc.req, rc.ctx).then(() => true);
    return handleExecute(rc.req, rc.res, rc.ctx, rc.broadcast);
  }
  if (rc.path === "execute/check" && rc.method === "POST") {
    return handleExecuteCheck(rc.req, rc.res, rc.ctx);
  }
  if (rc.path === "execute/status" && rc.method === "GET") {
    return handleExecuteStatus(rc.res, rc.runsDir);
  }
  const statusMatch = rc.path.match(/^execute\/status\/([^/?]+)$/);
  if (statusMatch && rc.method === "GET") {
    return handleExecuteStatusForTask(statusMatch[1], rc.res, rc.runsDir);
  }
  return null;
}

/** Routes: runs, runs/:id, runs/health, runs/reconcile, runs/:id/mark-stuck */
function routeRuns(rc: RouteContext): boolean | Promise<boolean> | null {
  if (!rc.path.startsWith("runs")) return null;

  if (rc.path === "runs/health" && rc.method === "GET") {
    return handleRunsHealth(rc);
  }
  if (rc.path === "runs/reconcile" && rc.method === "POST") {
    return handleReconcile(rc);
  }
  const markStuckMatch = rc.path.match(/^runs\/([^/?]+)\/mark-stuck$/);
  if (markStuckMatch && rc.method === "POST") {
    return handleMarkStuck(markStuckMatch[1], rc.res, rc.runsDir, rc.onStatusInvalidate);
  }
  const tailMatch = rc.path.match(/^runs\/([^/?]+)\/(log|events)$/);
  if (tailMatch && rc.method === "GET") {
    return tailMatch[2] === "log"
      ? handleRunLogTail(rc, tailMatch[1]!)
      : handleRunEventsTail(rc, tailMatch[1]!);
  }

  // GET /api/hench/runs — list runs with summary (?limit=N&offset=N&taskId=&scope=repo)
  if (rc.path === "runs" && rc.method === "GET") {
    let limit = 0;
    let offset = 0;
    let filterTaskId: string | null = null;
    let repoScope = false;
    if (rc.qIdx !== -1) {
      const params = new URLSearchParams(rc.fullPath.slice(rc.qIdx));
      ({ offset, limit } = pageParams(params));
      const taskIdStr = params.get("taskId");
      if (taskIdStr) filterTaskId = taskIdStr;
      repoScope = params.get("scope") === "repo";
    }

    // Opt-in: merge every worktree's runs. The default below is untouched.
    if (repoScope) return handleRunsRepoScope(rc, { limit, offset, filterTaskId });

    let files: string[];
    try {
      files = readdirSync(rc.runsDir);
    } catch {
      jsonResponse(rc.res, 200, { runs: [], total: 0 });
      return true;
    }

    const jsonFiles = files.filter((f) => f.endsWith(".json"));
    const total = jsonFiles.length;

    jsonFiles.sort((a, b) => b.localeCompare(a));

    const filesToLoad = (!filterTaskId && (limit > 0 || offset > 0))
      ? jsonFiles.slice(offset, limit > 0 ? offset + limit : undefined)
      : jsonFiles;

    const summaries: RunSummary[] = [];
    for (const file of filesToLoad) {
      const id = file.replace(/\.json$/, "");
      const run = loadRunFile(rc.runsDir, id);
      if (run && run.id && run.startedAt) {
        // When filtering by taskId, skip non-matching runs before building summary
        if (filterTaskId && run.taskId !== filterTaskId) continue;
        summaries.push(toRunSummary(run));
      }
    }

    summaries.sort((a, b) => b.startedAt.localeCompare(a.startedAt));

    // Apply limit/offset after taskId filtering (when both are present)
    const paginatedSummaries = filterTaskId && (limit > 0 || offset > 0)
      ? summaries.slice(offset, limit > 0 ? offset + limit : undefined)
      : summaries;

    jsonResponse(rc.res, 200, { runs: withTaskShortTitles(paginatedSummaries, rc.ctx.rexDir), total: filterTaskId ? summaries.length : total });
    return true;
  }

  // GET /api/hench/runs/:id — full run detail
  const runsMatch = rc.path.match(/^runs\/([^/?]+)$/);
  if (runsMatch && rc.method === "GET") {
    const runId = runsMatch[1];
    if (rc.qIdx !== -1 && new URLSearchParams(rc.fullPath.slice(rc.qIdx)).get("scope") === "repo") {
      return handleRunDetailRepoScope(rc, runId);
    }
    const run = loadRunFile(rc.runsDir, runId);
    if (!run) {
      errorResponse(rc.res, 404, `Run "${runId}" not found`);
      return true;
    }
    jsonResponse(rc.res, 200, withTaskShortTitle(run, rc.ctx.rexDir));
    return true;
  }

  return null;
}

/** Routes: config (GET/PUT) */
function routeConfig(rc: RouteContext): boolean | Promise<boolean> | null {
  // The sandbox switch is a local-config write, so it is routed with config.
  if (rc.path === "sandbox/off" && rc.method === "POST") {
    return handleSandboxOff(rc.req, rc.res, rc.ctx);
  }
  if (!rc.path.startsWith("config")) return null;

  if (rc.path === "config" && rc.method === "GET") {
    const fileConfig = loadHenchConfig(rc.ctx.projectDir);
    if (!fileConfig) {
      errorResponse(rc.res, 404, "Hench configuration not found. Run 'hench init' first.");
      return true;
    }
    const config = { ...fileConfig, ...localHenchSettings(rc.ctx.projectDir) };

    const fields = CONFIG_FIELD_META.map((field) => {
      const value = getNestedValue(config, field.path);
      const defaultValue = fieldDefaultForProject(field, rc.ctx.projectDir);
      // An absent key is the default by definition — hench fills it in on load
      // — so it is never marked as differing, whatever the default happens to be.
      const isDefault =
        value === undefined || JSON.stringify(value) === JSON.stringify(defaultValue);
      return {
        ...field,
        value,
        defaultValue,
        isDefault,
        impact: getImpact(field.path, value),
      };
    });

    jsonResponse(rc.res, 200, { config, fields });
    return true;
  }

  if (rc.path === "config" && rc.method === "PUT") {
    return handleConfigUpdate(rc.req, rc.res, rc.ctx);
  }
  if (rc.path === "config/changes" && rc.method === "GET") {
    jsonResponse(rc.res, 200, configChangesShown(rc.ctx.projectDir));
    return true;
  }
  if (rc.path === "config/accept" && rc.method === "POST") {
    return handleConfigAccept(rc.req, rc.res, rc.ctx);
  }
  return null;
}

/**
 * POST /api/hench/sandbox/off — turn the OS sandbox off for this project on
 * this machine: `"sandbox": { "mode": "off" }` in the user's
 * `.n-dx.local.json`, created when missing. The change the sandbox gate
 * offers; `ndx config sandbox.mode off .` does the same from a terminal.
 *
 * Body `{ confirm: true }`: the dialog that asks sends it, so a stray POST
 * changes nothing. 409 while a run holds n-dx's config, or when git tracks the
 * local file (the setting would be ignored and the write would land in the
 * repository). Never writes a tracked file and never starts a run.
 *
 * 200 `{ localFile, created }`.
 */
async function handleSandboxOff(req: IncomingMessage, res: ServerResponse, ctx: ServerContext): Promise<boolean> {
  const body = await readJsonBody(req, res);
  if (!body) return true;
  if (body.confirm !== true) {
    errorResponse(res, 400, "Turning the sandbox off needs an explicit confirmation: send { \"confirm\": true }.");
    return true;
  }
  try {
    const written = writeSandboxMode(ctx.projectDir, "off");
    jsonResponse(res, 200, { localFile: written.localFile, created: written.created });
  } catch (err) {
    jsonResponse(res, 409, { error: `The sandbox setting was not written: ${errorMessage(err)}` });
  }
  return true;
}

/** How long `ndx config accept` may take: it fingerprints a handful of config files. */
const CONFIG_ACCEPT_TIMEOUT_MS = 60_000;

/**
 * Why a run start is refused while n-dx's config changed after the last run
 * ended and no n-dx command wrote it, or null when nothing changed. The same
 * check `ndx work` makes before it reads any config (hench's
 * reviewConfigSinceLastRun), made here so the refusal reaches the caller with
 * the paths and the accept action instead of as a run that exits at once.
 */
function configChangedRefusal(projectDir: string): Record<string, unknown> | null {
  const paths = protectedConfigChangedSinceRun(projectDir);
  if (paths.length === 0) return null;
  const cli = readCliName(projectDir);
  return {
    error:
      `n-dx's own config changed after the last run ended, and no n-dx command made the change: ${paths.join(", ")}. ` +
      "A process a run starts can outlive it and write there, so the run was not started on the change unreviewed.",
    configChanged: true,
    paths,
    hint: `Review ${paths.join(", ")}. If the change is yours, accept it (Accept changes, or '${cli} config accept .') and start again.`,
  };
}

/** hench's token of the changes: see `ProtectedConfigChanges`. */
const CONFIG_CHANGES_TOKEN = /^[0-9a-f]{32}$/;

/**
 * GET /api/hench/config/changes — the config files that changed since the last
 * run and no n-dx command wrote, with the token of what is in them now. Never
 * what is in one. Reads only.
 *
 * When the record of the last run is itself lost, what changed is not known:
 * `recordLost`, and no path, since the record's is in the user's home folder.
 */
function configChangesShown(projectDir: string): { paths: string[]; recordLost?: true; token: string } {
  const { paths, token } = protectedConfigChanges(projectDir);
  const lost = paths.includes(protectedConfigRecordPath(projectDir));
  return lost ? { paths: [], recordLost: true, token } : { paths, token };
}

/**
 * POST /api/hench/config/accept — take n-dx's own config, as it is now, as
 * reviewed: what `ndx work --accept-config-changes` does before a run,
 * without starting one. Runs `ndx config accept`, which hands it to
 * `hench config accept`, through this server's own `ndx` (as readQueuePlan
 * does), so the record is written by the code that reads it.
 *
 * Refused (409) while a run is starting or running here, or while any run
 * holds the config: that run records the files as it leaves them, and what it
 * holds now is not what the user reviewed.
 *
 * Body `{ paths }`: the changed files the user was shown. Only those are
 * accepted: when the files that changed now are not the same set, nothing is
 * accepted and the 409 (`configChanged: true`, `code: "config-changed-again"`)
 * carries the new list to show instead. The accept itself is passed the
 * changes' token (`--expect`), so a shown file written again between this
 * check and hench's accept is refused the same way. Without `paths` (an older
 * client) whatever changed is accepted, as before.
 *
 * Body `{ token }` (with or without `paths`): the token GET config/changes gave
 * with what was shown. Only what still has it is accepted, so a file that was
 * shown and then changed again is refused too. The 409 then has what GET would
 * answer now. When nothing differs any more, the 200 has an empty `accepted`.
 *
 * 200 `{ accepted, remaining }`: the paths taken as reviewed, and any that
 * still differ (a write that landed after the accept).
 */
async function handleConfigAccept(req: IncomingMessage, res: ServerResponse, ctx: ServerContext): Promise<boolean> {
  const body = await readJsonBody(req, res);
  if (!body) return true;
  const shown = Array.isArray(body.paths) ? body.paths.filter((p): p is string => typeof p === "string") : null;
  const token = body.token;
  if (token !== undefined && !(typeof token === "string" && CONFIG_CHANGES_TOKEN.test(token))) {
    errorResponse(res, 400, "token must be the one GET /api/hench/config/changes gave");
    return true;
  }
  const { activeExecutions, startingTasks } = stateForCtx(ctx);
  const hold = configRunHolder(ctx.projectDir);
  if (hold || startingTasks.size > 0 || countDashboardRunning(activeExecutions) > 0) {
    const who = hold ? ` (pid ${hold.pid}, started ${hold.startedAt})` : "";
    const stale = hold ? ` If no run is in progress, remove ${hold.path}.` : "";
    jsonResponse(res, 409, {
      error: `A run is in progress${who}, so nothing was accepted. Accept after the run ends.${stale}`,
      code: "run-in-progress",
      ...(hold ? { run: { pid: hold.pid, startedAt: hold.startedAt, hold: hold.path } } : {}),
    });
    return true;
  }
  const current = protectedConfigChanges(ctx.projectDir);
  if (token !== undefined) {
    // Every file is back as the last run left it: nothing stands in the way of a run.
    if (current.paths.length === 0) {
      jsonResponse(res, 200, { accepted: [], remaining: [] });
      return true;
    }
    const now = configChangesShown(ctx.projectDir);
    if (token !== now.token || (shown && !samePathSet(shown, now.paths))) {
      jsonResponse(res, 409, changedAgainBody(now.paths, now));
      return true;
    }
  } else if (shown && !samePathSet(shown, current.paths)) {
    jsonResponse(res, 409, changedAgainBody(current.paths));
    return true;
  }
  const { bin, args: prefixArgs } = resolveNdxBin(ctx);
  const cli = readCliName(ctx.projectDir);
  const expected = token ?? (shown ? current.token : undefined);
  const expect = expected === undefined ? [] : [`--expect=${expected}`];
  const result = await exec(
    bin,
    [...prefixArgs, "config", "accept", "--format=json", ...expect, ctx.projectDir],
    { cwd: ctx.projectDir, timeout: CONFIG_ACCEPT_TIMEOUT_MS },
  );
  if (!result.launched || result.exitCode !== 0) {
    const detail = (result.stderr.trim() || result.stdout.trim() || "no output").slice(0, 2000);
    // hench refuses when the changes moved after the check above: show the new list.
    const moved = configChangedFromRunOutput(`${result.stderr}\n${result.stdout}`);
    if (moved) {
      const now = configChangesShown(ctx.projectDir);
      jsonResponse(res, 409, token === undefined ? changedAgainBody(moved.paths) : changedAgainBody(now.paths, now));
      return true;
    }
    // hench refuses on its own when a run took the hold after the check above.
    const status = /A run is in progress/.test(detail) ? 409 : 500;
    errorResponse(res, status, `'${cli} config accept' did not complete: ${detail}`);
    return true;
  }
  let accepted: string[] = [];
  try {
    const line = result.stdout.trim().split(/\r?\n/).reverse().find((l) => l.trim().startsWith("{"));
    const parsed = line ? JSON.parse(line) as { accepted?: unknown } : {};
    if (Array.isArray(parsed.accepted)) accepted = parsed.accepted.filter((p): p is string => typeof p === "string");
  } catch {
    // The record was written (exit 0); only the list of paths is lost.
  }
  // The lost record's own path is in the user's home folder: a page that asked by token never gets it.
  const record = protectedConfigRecordPath(ctx.projectDir);
  const said = (paths: string[]): string[] => (token === undefined ? paths : paths.filter((p) => p !== record));
  jsonResponse(res, 200, { accepted: said(accepted), remaining: said(protectedConfigChangedSinceRun(ctx.projectDir)) });
  return true;
}

function samePathSet(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((p) => right.has(p));
}

/** The 409 for an accept whose shown changes are not the ones on disk now. `now` is what GET config/changes answers. */
function changedAgainBody(paths: readonly string[], now: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    error:
      "n-dx's config changed again since these changes were shown, so nothing was accepted. " +
      "Review the files listed now, then accept again.",
    code: "config-changed-again",
    configChanged: true,
    ...now,
    paths,
  };
}

/** Routes: templates (GET/POST), templates/:id (GET/DELETE), templates/:id/apply */
function routeTemplates(rc: RouteContext): boolean | Promise<boolean> | null {
  if (!rc.path.startsWith("templates")) return null;

  if (rc.path === "templates" && rc.method === "GET") {
    return handleTemplateList(rc.res, rc.ctx);
  }
  if (rc.path === "templates" && rc.method === "POST") {
    return handleTemplateCreate(rc.req, rc.res, rc.ctx);
  }
  const applyMatch = rc.path.match(/^templates\/([a-z][a-z0-9-]+)\/apply$/);
  if (applyMatch && rc.method === "POST") {
    return handleTemplateApply(applyMatch[1], rc.res, rc.ctx);
  }
  const idMatch = rc.path.match(/^templates\/([a-z][a-z0-9-]+)$/);
  if (idMatch && rc.method === "GET") {
    return handleTemplateGet(idMatch[1], rc.res, rc.ctx);
  }
  if (idMatch && rc.method === "DELETE") {
    return handleTemplateDelete(idMatch[1], rc.res, rc.ctx);
  }
  return null;
}

/** Handle Hench API requests. Returns true if the request was handled. */
export function handleHenchRoute(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
  options?: HenchRouteOptions,
): boolean | Promise<boolean> {
  const url = req.url || "/";
  if (!url.startsWith(HENCH_PREFIX)) return false;

  const fullPath = url.slice(HENCH_PREFIX.length);
  const qIdx = fullPath.indexOf("?");
  const path = qIdx === -1 ? fullPath : fullPath.slice(0, qIdx);

  const rc: RouteContext = {
    path,
    fullPath,
    qIdx,
    method: req.method || "GET",
    req,
    res,
    ctx,
    runsDir: join(henchDirIn(ctx.projectDir), "runs"),
    broadcast,
    onStatusInvalidate: options?.onStatusInvalidate,
  };

  // Dispatch to sub-routers — first non-null result wins.
  return routeUsage(rc)
    ?? routeMetrics(rc)
    ?? routeMemory(rc)
    ?? routeThrottle(rc)
    ?? routeExecute(rc)
    ?? routeRuns(rc)
    ?? routeConfig(rc)
    ?? routeTemplates(rc)
    ?? routeConcurrency(rc)
    ?? routePlanQueue(rc)
    ?? false;
}

/** Routes: plan-queue (gated by hench.readyNext in route-feature-gates.ts) */
function routePlanQueue(rc: RouteContext): Promise<boolean> | null {
  if (rc.path === "plan-queue" && rc.method === "GET") return handlePlanQueue(rc.res, rc.ctx);
  return null;
}

/** How long `ndx work --plan-queue` may take: it reads the PRD and the claims, nothing more. */
const PLAN_QUEUE_TIMEOUT_MS = 60_000;

/**
 * GET /api/hench/plan-queue — the advisory lane plan for Live's Ready next.
 *
 * Spawns `ndx work --plan-queue --format=json` through the same ndx path a run
 * uses, so the rules stay hench's and web never imports it. The command starts
 * nothing and writes nothing; its JSON is passed through as hench printed it.
 * On a v1 PRD it answers `200 { layout: "v1" }`, as the product routes do:
 * the planner plans v2 only, so v1 is a state to show, not a failure. With no
 * PRD it answers `200 { layout: "none" }` the same way.
 */
async function handlePlanQueue(res: ServerResponse, ctx: ServerContext): Promise<boolean> {
  const read = await readQueuePlan(ctx);
  if (read.ok) jsonResponse(res, 200, read.plan);
  else if ("layout" in read) jsonResponse(res, 200, { layout: read.layout });
  else errorResponse(res, 500, read.failure);
  return true;
}

/**
 * The planner's plan, as `GET /api/hench/plan-queue` reads it: one spawn of
 * `ndx work --plan-queue --format=json`, its JSON passed through as hench
 * printed it. The Sidecar Guide lens reads it through here too, so there is
 * one spawn and one parse. `signal` aborts the spawn.
 *
 * A v1 PRD, or no PRD, is answered here, before the spawn, rather than in the
 * handler: the planner refuses both anyway, so neither caller should pay for a
 * spawn, and the Guide lens's run-plan card gets the same reason as text.
 * Only when hench plans from the layout's rex folder, compared as resolved
 * paths: `ndx migrate` and `ndx init` act on that folder, so for any other
 * folder, or one hench's config leaves undetermined, the planner answers.
 */
export async function readQueuePlan(
  ctx: ServerContext,
  signal?: AbortSignal,
): Promise<{ ok: true; plan: QueuePlan } | { ok: false; layout: "v1" | "none"; failure: string } | { ok: false; failure: string }> {
  const cli = readCliName(ctx.projectDir);
  const planned = resolveEffectiveHenchRexDir(ctx.projectDir);
  if (planned !== undefined && resolve(planned) === resolve(ctx.rexDir) && (await prdLayout(ctx.rexDir)) !== "v2") {
    return rexDirHoldsPrd(ctx.rexDir)
      ? { ok: false, layout: "v1", failure: `the queue planner plans v2 PRDs (product/ and changes/); this project is still on v1. Run '${cli} migrate' to move it to v2` }
      : { ok: false, layout: "none", failure: `the queue planner plans the project's PRD, and this project has no PRD yet. Run '${cli} init' to set one up` };
  }
  const { bin, args: prefixArgs } = resolveNdxBin(ctx);
  const result = await exec(
    bin,
    [...prefixArgs, "work", "--plan-queue", "--format=json", ctx.projectDir],
    { cwd: ctx.projectDir, timeout: PLAN_QUEUE_TIMEOUT_MS, ...(signal && { signal }) },
  );
  if (!result.launched || result.exitCode !== 0) {
    const detail = (result.stderr.trim() || result.stdout.trim() || "no output").slice(0, 2000);
    return { ok: false, failure: `'${cli} work --plan-queue' did not complete: ${detail}` };
  }
  try {
    const plan = JSON.parse(result.stdout.slice(result.stdout.indexOf("{"))) as QueuePlan;
    const short = shortTitlesById(ctx.rexDir);
    return { ok: true, plan: withPlannedRowText(plan, (id) => short.get(id)) };
  } catch {
    return { ok: false, failure: `'${cli} work --plan-queue' printed no plan: ${result.stdout.slice(0, 2000)}` };
  }
}

/** Routes: concurrency */
function routeConcurrency(rc: RouteContext): boolean | null {
  if (rc.path === "concurrency" && rc.method === "GET") {
    return handleConcurrency(rc.res, rc.ctx);
  }
  return null;
}

/** Handle PUT /api/hench/config — validate and apply config changes. */
async function handleConfigUpdate(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
): Promise<boolean> {
  const configPath = henchConfigPath(ctx.projectDir);

  // Load current config
  const current = loadHenchConfig(ctx.projectDir);
  if (!current) {
    errorResponse(res, 404, "Hench configuration not found. Run 'hench init' first.");
    return true;
  }

  // Parse request body
  const body = await readJsonBody(req, res);
  if (body === undefined) return true;

  const changes = body.changes as Record<string, unknown> | undefined;
  if (!changes || typeof changes !== "object") {
    errorResponse(res, 400, "Request body must include a 'changes' object with field path/value pairs");
    return true;
  }

  // Validate and apply each change
  const errors: string[] = [];
  const applied: Array<{ path: string; oldValue: unknown; newValue: unknown; impact: string }> = [];
  // `HENCH_LOCAL_ONLY_SETTINGS` keys go to .n-dx.local.json: the trust review
  // reads them from .hench/config.json as the repository's credential
  // routing, so the user's choice written there would be ignored until the
  // checkout is trusted. The hench file keeps the neutral value.
  const localBefore = localHenchSettings(ctx.projectDir);
  const localChanges: Record<string, unknown> = {};

  for (const [fieldPath, newValue] of Object.entries(changes)) {
    const field = CONFIG_FIELD_META.find((f) => f.path === fieldPath);
    if (!field) {
      errors.push(`Unknown field: ${fieldPath}`);
      continue;
    }

    const validationError = validateFieldValue(field, newValue);
    if (validationError) {
      errors.push(validationError);
      continue;
    }

    if (fieldPath === "provider" && typeof newValue === "string") {
      const vendorError = validateProviderForVendor(newValue, resolveActiveVendor(ctx.projectDir));
      if (vendorError) {
        errors.push(vendorError);
        continue;
      }
    }

    const oldValue = localBefore[fieldPath] ?? getNestedValue(current, fieldPath);
    if (isHenchLocalOnlySetting(fieldPath)) {
      localChanges[fieldPath] = newValue;
      // Local-only keys are top-level; an `undefined` neutral (optional
      // claudePath) leaves the key out of .hench/config.json.
      const neutral = HENCH_LOCAL_ONLY_SETTINGS[fieldPath];
      if (neutral === undefined) delete current[fieldPath];
      else current[fieldPath] = neutral;
    } else {
      setNestedValue(current, fieldPath, newValue);
    }
    applied.push({
      path: fieldPath,
      oldValue,
      newValue,
      impact: getImpact(fieldPath, newValue),
    });
  }

  if (errors.length > 0) {
    errorResponse(res, 400, `Validation errors: ${errors.join("; ")}`);
    return true;
  }

  // A single-member write into a group hench reads whole (e.g. the first
  // retry.* edit on a config with no retry block) must not leave a partial
  // group on disk — complete it from the defaults before serializing.
  completeConfigGroups(current);

  // Sibling constraints are only decidable on the finished config, so they run
  // after completion: a lone `prune.triggerPairs` edit is filled out from the
  // defaults first, and the pair it produces has to be one hench will load.
  // Named for what it is — a validation message, not a caught value — so the
  // error-message policy's caught-value scan does not read `${…Error}` as one.
  const constraintViolation = validateConfigConstraints(current);
  if (constraintViolation) {
    errorResponse(res, 400, `Validation errors: ${constraintViolation}`);
    return true;
  }

  // Write back. The local file first: it refuses an unparseable file, and
  // the hench file must not lose its value to the neutral one when the value
  // never reached the local file.
  try {
    const { configFile, localConfigFile } = resolveLayout(ctx.projectDir);
    // Refused (409) while a run holds n-dx's config, before either file is
    // written, so the save is all or nothing and the run has nothing to revert.
    // Under the config write lock throughout, so a run cannot take its hold
    // and snapshot between the check and the last write.
    withConfigWriteLock(ctx.projectDir, () => {
      if (Object.keys(localChanges).length > 0) refuseWhileRunHoldsConfig(ctx.projectDir);
      for (const [key, value] of Object.entries(localChanges)) {
        writeOwnConfig(ctx.projectDir, [localConfigFile, configFile], () => {
          writeHenchLocalSetting(ctx.projectDir, key, value);
        });
      }
      writeFileSync(configPath, JSON.stringify(current, null, 2) + "\n", "utf-8");
    });
  } catch (err) {
    if (respondIfConfigHeld(res, err)) return true;
    errorResponse(res, 500, `Failed to write config: ${errorMessage(err)}`);
    return true;
  }

  // Fail-forward commits the change; a no-op when the mode is off. The
  // pre-run menu writes this same file through this same handler, so both
  // surfaces commit by one path. The local file is the user's and git-ignored.
  await commitSettingsChange(ctx.projectDir, configPath, "hench");

  jsonResponse(res, 200, { applied, config: { ...current, ...localBefore, ...localChanges } });
  return true;
}

// ── Task execution ───────────────────────────────────────────────────

/**
 * Statuses a dashboard run may start from. `in_progress` only when no live run
 * in any worktree and no other worktree's claim holds the task — hench resumes
 * it. `blocked` is not here: hench refuses blocked tasks, so the route answers
 * 409 naming the blockers rather than spawning a run that exits at once.
 */
const ACTIONABLE_STATUSES = new Set(["pending", "deferred", "in_progress"]);

/**
 * The run-mode vocabulary, re-exported from `src/shared/run-options.ts`.
 *
 * It moved there when the mode started travelling through `workCommandArgs`
 * and the hub's queue: the server spawns the run, the hub replays it and the
 * viewer picks it, so the definition belongs in the layer all three read. The
 * names stay exported here because this is where callers already import them
 * from, and because the 400 below quotes them.
 */
export type { RunMode };
export { MAX_DASHBOARD_ITERATIONS };

/** Execution status for a single task run. */
export interface TaskExecutionStatus {
  taskId: string;
  taskTitle: string;
  runId: string;
  /** `held`: stopped between tasks for an update, and resumes once it is installed. */
  status: "starting" | "running" | "completed" | "failed" | "held";
  startedAt: string;
  finishedAt?: string;
  lastOutput?: string;
  /** Set with `held`: tasks of a fixed count still to run, or null for a loop. */
  remaining?: number | null;
  /** Live tokens/sec metric from the most recent LLM turn (API-mode vendors only). */
  tokensPerSecond?: number;
  error?: string;
  exitCode?: number | null;
  /** The run was started with `--reset-deferred` (the task was deferred). */
  resetDeferred?: boolean;
  /**
   * How many tasks this run works through. Absent means `single` — every
   * execution recorded before run modes existed, and every request that does
   * not ask for one.
   */
  mode?: RunMode;
  /** Task count for `mode: "iterations"`. Absent for the other modes. */
  iterations?: number;
  /**
   * Set on a failed run that hench stopped because n-dx's own config changed
   * after the last run ended: the changed paths, for the Accept changes action.
   */
  configChanged?: { paths: string[] };
  /**
   * Set on a failed run that hench stopped at the sandbox gate: where the
   * switch is and how to set it, for the offer to turn the sandbox off.
   */
  sandboxGate?: SandboxGateInfo;
}

/** What a run's output says about a config-changed refusal: the message and the paths. */
export interface RunConfigChangedRefusal {
  message: string;
  paths: string[];
}

/**
 * Recognise hench's config-changed refusal in a finished run's output by its
 * stable code (`Error: [NDX_CLI_CONFIG_CHANGED_SINCE_RUN] …`, printed by
 * hench's handleCLIError) and read the paths back from the message, between
 * "made the change: " and the first ". " (ConfigChangedSinceRunError keeps
 * that shape). Null for any other output.
 *
 * The run's output is the only channel from a spawned `ndx work` back to this
 * server, so the structure is recovered from text keyed on the code rather
 * than carried as data.
 */
export function configChangedFromRunOutput(output: string): RunConfigChangedRefusal | null {
  const marker = `[${CLI_ERROR_CODES.CONFIG_CHANGED_SINCE_RUN}] `;
  const at = output.indexOf(marker);
  if (at < 0) return null;
  const line = output.slice(at + marker.length).split(/\r?\n/, 1)[0].trim();
  const lead = "made the change: ";
  const start = line.indexOf(lead);
  if (start < 0) return { message: line, paths: [] };
  const rest = line.slice(start + lead.length);
  const end = rest.indexOf(". ");
  const list = end < 0 ? rest.replace(/\.$/, "") : rest.slice(0, end);
  return { message: line, paths: list.split(", ").map((p) => p.trim()).filter(Boolean) };
}

/** Regex (global) to find all tok/s metrics in a chunk via matchAll. */
const TOK_PER_SEC_RE = /⚡\s*([\d.]+)\s*tok\/s/g;
/** Regex (non-global) to test whether a single line is a tok/s metric line. */
const TOK_PER_SEC_LINE_RE = /⚡\s*[\d.]+\s*tok\/s/;

/** One dashboard-started task execution. */
interface ActiveExecution {
  runId: string;
  handle: ManagedChild;
  state: TaskExecutionStatus;
}

/** Load and parse prd.json from disk. */
function loadPRDForExecute(ctx: ServerContext): Record<string, unknown> | null {
  return loadPRDSync(ctx.rexDir) as Record<string, unknown> | null;
}

/**
 * Refuse the Execute request when this build would re-slug the PRD tree.
 *
 * The same gate `ndx work` applies, for the same reason: the run this route
 * spawns writes the PRD when it completes its task, so starting one against a
 * tree written under a different slug rule turns a whole-tree rewrite into a
 * "task completed" commit. Refusing here rather than letting the spawned run
 * refuse means the dashboard can say why — a run that exits non-zero a second
 * after it starts reads as a crash.
 *
 * Goes to the store rather than `loadPRDSync`, which answers from
 * `.rex/.cache/prd.json` and the legacy flat files. The question here is about
 * the tree on disk, so the tree is what has to be read: a cache hit would let
 * the gate pass on a repository whose `.rex/prd_tree/` it never looked at.
 *
 * @returns The refusal, or `null` when this build may write the tree.
 */
async function readTreeConformanceRefusal(
  ctx: ServerContext,
): Promise<Awaited<ReturnType<typeof checkTreeConformance>>> {
  // No folder tree, nothing to be non-conformant. Checked before the load
  // because loading a project that has no PRD at all throws, and "there is no
  // PRD" is the caller's 404 to report, not this gate's failure.
  if (!existsSync(join(ctx.rexDir, PRD_TREE_DIRNAME))) return null;

  const store = await resolveStore(ctx.rexDir);
  const doc = await store.loadDocument();

  return await checkTreeConformance(
    ctx.rexDir,
    join(ctx.rexDir, PRD_TREE_DIRNAME),
    doc.items,
  );
}

/**
 * How long the dashboard gives `rex migrate-slugs` before treating it as hung.
 *
 * Matches hench's gate. The request is held open for the duration because the
 * operator is watching a button; a job queue for a command that takes seconds
 * would be more machinery than the thing it manages.
 */
const MIGRATION_TIMEOUT_MS = 10 * 60_000;

/**
 * Run `rex migrate-slugs` on behalf of an operator who asked for it, then stop.
 *
 * The dashboard mirror of hench's gate offer, and it stops for the same reason:
 * the migration rewrites every path that does not match the running rule, which
 * can be the whole tree, and that rename has to land in a commit of its own
 * where somebody can look at it. Starting the run afterwards would carry it
 * into a "task completed" commit instead — the 2026-09-17 incident with the
 * review step deleted rather than automated. So this answers 200 and starts
 * nothing; the operator reviews, commits, and presses the button again.
 *
 * **What counts as an operator here.** The server has no session, no auth and
 * no notion of who is calling — it is loopback-only by design. So consent is
 * not inferred from the request; it is *carried* by it. The first Execute gets
 * a 412 naming what is wrong and whether a migration would fix it, and only a
 * second, explicit `{ migrateSlugs: true }` runs anything. A scripted client
 * has to opt in as deliberately as a human clicking the button, which is the
 * same bar `--yes` fails to clear on the CLI side.
 *
 * @returns `true` — the caller always stops, whether this succeeded or not.
 */
async function runTreeMigration(
  res: ServerResponse,
  ctx: ServerContext,
): Promise<boolean> {
  const { bin, args: prefixArgs } = resolveNdxBin(ctx);
  const result = await exec(
    bin,
    // rex's branch guard refuses whole-tree rewrites off the default branch
    // unless asked to proceed. The double-confirm above (a 412 naming the
    // fix, then a second explicit `{ migrateSlugs: true }`) is consent to
    // *run the migration*, not to run it on a feature branch — those are
    // different questions, and a migration accepted on a feature branch is
    // exactly the shape of the 2026-09-17 incident this route exists to
    // avoid repeating. `--allow-on-branch` is deliberately not passed, so
    // the guard still applies: on a feature branch the operator sees rex's
    // refusal (naming the branch) in the 500 response instead of an
    // unreviewed whole-tree rewrite going through silently.
    [...prefixArgs, "rex", "migrate-slugs", "--format=json", ctx.projectDir],
    { cwd: ctx.projectDir, timeout: MIGRATION_TIMEOUT_MS },
  );

  if (!result.launched || result.exitCode !== 0) {
    const detail = (result.stderr.trim() || result.stdout.trim() || "no output").slice(0, 2000);
    errorResponse(
      res,
      500,
      `'rex migrate-slugs' did not complete: ${
        result.launched ? `exit ${result.exitCode ?? "killed"}` : "the command never ran"
      }.\n${detail}`,
    );
    return true;
  }

  let summary: Record<string, unknown> = {};
  try {
    const start = result.stdout.indexOf("{");
    if (start !== -1) summary = JSON.parse(result.stdout.slice(start)) as Record<string, unknown>;
  } catch {
    // Left empty: the command exited 0, so the migration happened. Reporting
    // "failed" over an unreadable summary would send the operator looking for
    // damage that is not there.
  }

  // The tree's paths have all changed, so the derived cache is now describing
  // files that no longer exist.
  try {
    refreshPRDCache(ctx.rexDir, (await (await resolveStore(ctx.rexDir)).loadDocument()) as never);
  } catch {
    // A stale cache is a display problem the watcher corrects; it must not turn
    // a successful migration into a reported failure.
  }

  jsonResponse(res, 200, {
    migrated: true,
    entriesRenamed: summary.entriesRenamed ?? null,
    entriesUnchanged: summary.entriesUnchanged ?? null,
    slugRuleRecorded: summary.slugRuleRecorded ?? null,
    message:
      "The PRD tree was migrated. The task was not started, so the rename gets a commit of " +
      "its own — review it and commit it, then start the task again. 'rex restore' undoes " +
      "the migration if the diff is not what you expected.",
  });
  return true;
}

/**
 * Wire shape for per-item rollup consumed by the tree view.
 *
 * Combines token totals (self/descendants/total with runCount) with a
 * duration triple (`totalMs`, `runningMs`, `isRunning`) so the dashboard
 * can render both columns from a single fetch.
 *
 * Mirrors rex's `ItemTokenTotals` + `ItemDurationTotals` projected to the
 * subset the dashboard actually renders; keeping the wire shape narrow
 * lets viewer-side types stay small and makes the contract explicit.
 */
interface ItemUsageBucketWire {
  totalTokens: number;
  runCount: number;
  /** Fresh (uncached) input tokens. */
  inputTokens: number;
  /** Output tokens. */
  outputTokens: number;
  /** Input tokens written to the prompt cache. */
  cacheCreationTokens: number;
  /** Input tokens served from the prompt cache. */
  cacheReadTokens: number;
  /**
   * USD cost of this bucket, summed from per-run figures priced at each run's
   * own model.
   *
   * The dashboard leads with this rather than with `totalTokens`, which is
   * dominated by cache reads — billed at about a tenth of the input rate — and
   * so reads as tens of millions for work that cost a few dollars.
   */
  costUsd: number;
}

interface ItemUsageRollupWire {
  self: ItemUsageBucketWire;
  descendants: ItemUsageBucketWire;
  total: ItemUsageBucketWire;
  duration: {
    totalMs: number;
    runningMs: number;
    isRunning: boolean;
  };
}

/** Project one rollup tuple onto the wire bucket shape. */
function projectBucket(t: ItemTokenTuple, runCount: number): ItemUsageBucketWire {
  return {
    totalTokens: t.total,
    runCount,
    inputTokens: t.input,
    outputTokens: t.output,
    cacheCreationTokens: t.cacheCreation,
    cacheReadTokens: t.cacheRead,
    costUsd: t.costUsd ?? 0,
  };
}

function projectRollup(
  t: ItemTokenTotals,
  selfRunCount: number,
  duration: ItemDurationTotals,
): ItemUsageRollupWire {
  const totalRunCount = t.runCount;
  const descendantRunCount = totalRunCount - selfRunCount;
  return {
    self: projectBucket(t.self, selfRunCount),
    descendants: projectBucket(t.descendants, descendantRunCount),
    total: projectBucket(t.total, totalRunCount),
    duration: {
      totalMs: duration.totalMs,
      runningMs: duration.runningMs,
      isRunning: duration.isRunning,
    },
  };
}

function buildItemRollup(
  items: PRDDocument["items"],
  contributions: ItemRunTokens[],
): Record<string, ItemUsageRollupWire> {
  const aggregation = aggregateItemTokenUsage(items, contributions);
  const { durations } = aggregateItemDurations(items);
  // Count runs directly attributed to each item so we can split
  // `total.runCount` into self vs. descendants without recomputing.
  const selfRunCountById = new Map<string, number>();
  for (const c of contributions) {
    selfRunCountById.set(c.itemId, (selfRunCountById.get(c.itemId) ?? 0) + 1);
  }
  const emptyDuration: ItemDurationTotals = {
    totalMs: 0,
    runningMs: 0,
    isRunning: false,
  };
  const out: Record<string, ItemUsageRollupWire> = {};
  for (const [id, totals] of aggregation.totals) {
    out[id] = projectRollup(
      totals,
      selfRunCountById.get(id) ?? 0,
      durations.get(id) ?? emptyDuration,
    );
  }
  return out;
}

/** Recursively find a PRD item by ID. */
function findPRDItem(
  items: Array<Record<string, unknown>>,
  id: string,
): Record<string, unknown> | null {
  for (const item of items) {
    if (item.id === id) return item;
    const children = item.children as Array<Record<string, unknown>> | undefined;
    if (children) {
      const found = findPRDItem(children, id);
      if (found) return found;
    }
  }
  return null;
}

/** A blocking item as the blocked-task 409 names it. */
export interface BlockerSummary {
  id: string;
  title: string;
  status: string;
}

/** `"Title" (id, status)` for each blocker, comma-separated. */
export function nameBlockers(blockers: readonly BlockerSummary[]): string {
  return blockers.map((b) => `"${b.title}" (${b.id}, ${b.status})`).join(", ");
}

/**
 * The task's blockers that are not completed, as `--require-unblocked` judges
 * them (a blocker missing from the PRD counts as open). Empty when the PRD or
 * the task cannot be read.
 */
export function openTaskBlockers(ctx: ServerContext, taskId: string): BlockerSummary[] {
  const items = loadPRDForExecute(ctx)?.items as Array<Record<string, unknown>> | undefined;
  const task = items ? findPRDItem(items, taskId) : null;
  return items && task ? describeBlockers(items, task).filter((b) => b.status !== "completed") : [];
}

/**
 * What a work card names: the task's name (short title, else title) and the
 * change it sits in, or the change's own name when it has no tasks and runs as
 * one task. Null when the
 * PRD does not know the id. A v1 tree has no change, so only the title.
 */
export function describeRunnable(ctx: ServerContext, taskId: string): string | null {
  const items = loadPRDForExecute(ctx)?.items as PRDItem[] | undefined;
  if (!items) return null;
  for (const { item, parents } of walkTree(items)) {
    if (item.id !== taskId) continue;
    // The task and its change are named by short title, where they have one.
    return runnableRowText({
      title: shownTitle(item),
      chain: parents.map((p) => ({ title: shownTitle(p), itemType: itemTypeOf(p) })),
      runsAsOneTask: runsAsOneTask(item),
    });
  }
  return null;
}

/** The task's `blockedBy` items, with titles; an id no longer in the PRD keeps its id as title. */
function describeBlockers(
  items: Array<Record<string, unknown>>,
  task: Record<string, unknown>,
): BlockerSummary[] {
  const ids = Array.isArray(task.blockedBy)
    ? task.blockedBy.filter((id): id is string => typeof id === "string")
    : [];
  return ids.map((id) => {
    const blocker = findPRDItem(items, id);
    return {
      id,
      title: typeof blocker?.title === "string" ? blocker.title : id,
      status: typeof blocker?.status === "string" ? blocker.status : "missing",
    };
  });
}

/** A recorded run that may still be working a task. */
interface HoldingRun {
  runId: string;
  liveness: RunLiveness;
  reason: string;
  worktree?: RunWorktree;
}

/** A {@link HoldingRun} with the task it holds and the root of the worktree whose runs directory records it. */
export interface HeldRun extends HoldingRun {
  taskId: string;
  root: string;
}

/**
 * The first run recorded `running` for `taskId`, in any worktree of the
 * repository (the served directory alone outside one), that is not confirmed
 * dead. Judged as `GET /api/hench/runs/health` judges it.
 */
async function findHoldingRun(ctx: ServerContext, taskId: string): Promise<HoldingRun | null> {
  const [first] = await collectHeldRuns(ctx, taskId);
  if (!first) return null;
  const { taskId: _task, root: _root, ...holding } = first;
  return holding;
}

/**
 * Every run recorded `running` that is not confirmed dead, in any worktree of
 * the repository (the served directory alone outside one), optionally only
 * those of `taskId`. One pass over each runs directory, so a caller asking
 * about many tasks reads the directories once.
 */
export async function collectHeldRuns(ctx: ServerContext, taskId?: string): Promise<HeldRun[]> {
  const now = Date.now();
  const held: HeldRun[] = [];
  for (const target of await resolveRunTargets(ctx)) {
    let files: string[];
    try {
      files = readdirSync(target.runsDir);
    } catch {
      continue; // no runs directory: no runs
    }
    const liveLocks = collectLiveLocks(locksDirOf(resolveLayout(target.root).henchDir));
    const executions = dashboardExecutionsFor(target.root);
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      const run = loadRunFile(target.runsDir, file.replace(/\.json$/, ""));
      if (!run || run.status !== "running" || typeof run.taskId !== "string") continue;
      if (taskId !== undefined && run.taskId !== taskId) continue;
      const verdict = judgeRunLiveness(livenessInputOf(run), { liveLocks, now }, executions);
      if (verdict.liveness === "orphaned") continue;
      held.push({
        taskId: run.taskId,
        root: target.root,
        runId: String(run.id ?? file.replace(/\.json$/, "")),
        liveness: verdict.liveness,
        reason: verdict.reason,
        ...(target.worktree ? { worktree: target.worktree } : {}),
      });
    }
  }
  return held;
}

/** Broadcast an execution state update. */
function broadcastExecState(
  broadcast: WebSocketBroadcaster | undefined,
  state: TaskExecutionStatus,
): void {
  if (!broadcast) return;
  broadcast({
    type: "hench:task-execution-progress",
    state: { ...state },
    timestamp: new Date().toISOString(),
  });
}

/**
 * What an execute request would get, short of spawning: a refusal with the
 * status and body the operator should see, consent to a slug migration, or
 * the task and options a run would start with.
 */
type ExecuteVerdict =
  | { kind: "refused"; status: number; body: Record<string, unknown> }
  | { kind: "migrate" }
  | {
    kind: "runnable";
    taskId: string;
    task: Record<string, unknown>;
    status: string;
    options: RunOptions;
    /** How many tasks the request works through; `single` when it named none. */
    mode: RunMode;
    /** Task count for `mode: "iterations"`, already range-checked. */
    iterations?: number;
    /** The request is the queue's Run button: the run is confined to the planned queue (`--queue-only`). */
    queueOnly?: true;
    /** The hub's replay of a run held for an update: it runs unpinned (see {@link judgeResume}). */
    resume?: true;
    /**
     * Run settings to save on the task before it starts (`saveRun`), checked
     * against the same validator and version as `PUT /api/hench/prep`. Saved
     * by the spawn path only, after every gate above it has passed.
     */
    saveRun?: SaveRunRequest;
  };

const refused = (status: number, body: Record<string, unknown>): ExecuteVerdict =>
  ({ kind: "refused", status, body });

/** Run `fn`, returning what it threw as a value instead of throwing it. */
function attempt<T>(fn: () => T): { ok: true; value: T } | { ok: false; error: Error } {
  try {
    return { ok: true, value: fn() };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err : new Error(String(err)) };
  }
}

const alreadyStarting =(taskId: string): Record<string, unknown> =>
  ({ error: "Task is already starting from another request", taskId });

/**
 * Every check `POST /api/hench/execute` makes before it spawns, in its order.
 * Shared with `POST /api/hench/execute/check`, so the hub can ask whether a
 * request it is about to queue would be refused when its turn came — and the
 * answer cannot drift from the one the start gives.
 */
async function judgeExecuteRequest(
  ctx: ServerContext,
  body: Record<string, unknown>,
  { holdsReservation = false, asPending = false }: { holdsReservation?: boolean; asPending?: boolean } = {},
): Promise<ExecuteVerdict> {
  const { activeExecutions, startingTasks } = stateForCtx(ctx);
  const taskId = body.taskId as string | undefined;
  if (!taskId || typeof taskId !== "string") return refused(400, { error: "taskId is required" });

  // Options are only ever translated through the allow-list; anything else is
  // a 400 naming the key, before anything is read or spawned.
  const checkedOptions = await validateRunOptions(ctx.projectDir, body.options);
  if (!checkedOptions.ok) return refused(400, { error: checkedOptions.error, key: checkedOptions.key });
  const options = checkedOptions.options;

  // The run mode is judged here rather than at the spawn, so `execute/check`
  // answers for it too. The hub asks that route before queuing anything, and a
  // mode only the spawn refused would be accepted into the queue and then run
  // as a single task — the drift this function's docblock exists to prevent.
  const checkedMode = checkRunMode(body);
  if (!checkedMode.ok) return refused(400, { error: checkedMode.error });
  if (body.queueOnly !== undefined && typeof body.queueOnly !== "boolean") {
    return refused(400, { error: "queueOnly must be true or false" });
  }

  // Settings to save on the task when it starts (Start Working's one click on
  // a task with none). Shape and values are checked here, as a PUT would check
  // them, so a malformed block is a 400 before anything is read or written.
  let saveRun: SaveRunRequest | undefined;
  if (body.saveRun !== undefined) {
    const checkedSave = await checkSaveRunRequest(ctx.projectDir, body.saveRun);
    if (!checkedSave.ok) {
      return refused(400, { error: checkedSave.error, ...(checkedSave.key ? { key: checkedSave.key } : {}) });
    }
    saveRun = checkedSave.request;
  }

  // Tree-level fault first: on a tree this build would re-slug, no task is
  // runnable, so reporting it before the per-task checks keeps the operator
  // from reading a repository fault as a problem with the task they picked.
  const treeRefusal = await readTreeConformanceRefusal(ctx);
  if (treeRefusal) {
    // The second request, carrying the operator's explicit yes to the rename
    // the 412 below described. Bounded by `migratable`: a tree on a *newer*
    // rule is refused however loudly the client asks, because migrating there
    // is a downgrade wearing a migration's name and `rex migrate-slugs` would
    // refuse it too.
    if (body.migrateSlugs === true && treeRefusal.migratable) return { kind: "migrate" };

    // 412 Precondition Failed: the request is well-formed and the task is fine;
    // the repository is in a state that forbids acting on it. `migratable` is
    // what lets the viewer offer the fix rather than only quote the problem —
    // and, just as importantly, withhold the offer when the fix is elsewhere.
    return refused(412, { error: treeRefusal.message, migratable: treeRefusal.migratable });
  }

  // A migrate request is consent to the rename, never to a run. Reaching here
  // with it means the tree needs no migration — typically it was migrated
  // between the 412 and the click — so falling through would start the task
  // from the button that promised not to.
  if (body.migrateSlugs === true) {
    return refused(409, {
      error: "The PRD tree already matches this build's slug rule, so there is nothing to migrate. " +
        "The task was not started — press Start to run it.",
    });
  }

  if (body.resume === true) return judgeResume(ctx, taskId, options, checkedMode, body.queueOnly === true);

  // Validate task exists in PRD
  const doc = loadPRDForExecute(ctx);
  if (!doc) return refused(404, { error: "PRD not found. Run 'rex init' first." });

  const items = doc.items as Array<Record<string, unknown>> | undefined;
  if (!items) return refused(404, { error: "PRD has no items" });

  const task = findPRDItem(items, taskId);
  if (!task) return refused(404, { error: `Task "${taskId}" not found in PRD` });

  const eligibilityRefusal = unitRefusal(items as unknown as PRDItem[], doc.product as V2Tree["product"] | undefined)(task as unknown as PRDItem);
  if (eligibilityRefusal) return refused(400, { error: eligibilityRefusal, taskId });

  // Validate task is actionable
  const isReleased = asPending && (task.status === "blocked" || task.status === "failing");
  const status = isReleased ? "pending" : task.status as string;
  if (status === "blocked") {
    const blockers = describeBlockers(items, task);
    const named = blockers.length > 0 ? nameBlockers(blockers) : "no recorded blockers";
    return refused(409, {
      error: `Task is blocked by ${named}. Finish or unblock ${blockers.length === 1 ? "it" : "them"} first.`,
      taskId,
      blockedBy: blockers,
    });
  }
  // The spawned run would refuse too, but only after this route answered 202:
  // judged here, a refusal reaches the caller instead of a run that exits at once.
  if (options.requireUnblocked) {
    const open = describeBlockers(items, task).filter((b) => b.status !== "completed");
    if (open.length > 0) {
      return refused(409, {
        error: `Task is waiting on unfinished work: ${nameBlockers(open)}. requireUnblocked refuses to start it until ${open.length === 1 ? "that blocker is" : "those blockers are"} completed.`,
        taskId,
        blockedBy: open,
      });
    }
  }
  if (!ACTIONABLE_STATUSES.has(status)) {
    return refused(409, {
      error: `Task is in "${status}" status and cannot be executed. Only pending, deferred, or in-progress tasks with no live run can be triggered.`,
    });
  }

  // Check if new executions are paused via throttle controls
  if (throttleState.paused) {
    return refused(503, { error: "New executions are paused. Resume via the throttle controls before starting new tasks." });
  }

  // Check for concurrent execution
  if (!holdsReservation && startingTasks.has(taskId)) return refused(409, alreadyStarting(taskId));
  if (activeExecutions.has(taskId)) {
    const active = activeExecutions.get(taskId)!;
    return refused(409, { error: "Task is already being executed", runId: active.runId, taskId });
  }

  // Another worktree of this repository may hold the task. The spawned run
  // would refuse it too; answering here names the worktree instead of
  // surfacing a failed process. Outside a git repo the store is a no-op.
  const claimedBy = await openClaimsStore(ctx.projectDir)
    .isClaimedByOther(taskId, resolveClaimHolder(ctx.projectDir));
  if (claimedBy) {
    // A held claim is not a running one: its run ended by refusing to
    // complete the task because work was left uncommitted, and "is being
    // worked on" would send the operator looking for a process that is not
    // there. Name the hold and the way to free it instead.
    const error = claimedBy.reason === "uncommitted-work"
      ? `Task is held by another worktree: a run in ${claimedBy.worktreeRoot} refused to complete it ` +
        `because its work is still uncommitted. Deal with that work there, or free the task with ` +
        `'${readCliName(ctx.projectDir)} claim release ${taskId}'.`
      : `Task is being worked on in another worktree: ${claimedBy.worktreeRoot}`;
    return refused(409, {
      error,
      taskId,
      claimedBy: {
        worktreeRoot: claimedBy.worktreeRoot,
        pid: claimedBy.pid,
        host: claimedBy.host,
        claimedAt: claimedBy.claimedAt,
        expiresAt: claimedBy.expiresAt,
        ...(claimedBy.reason ? { reason: claimedBy.reason } : {}),
      },
    });
  }

  // An in-progress task is resumable only when nothing is still working it.
  // A run that cannot be confirmed dead (live, foreign host, or unknown) holds
  // it: starting a second agent on the same task is worse than a refusal.
  if (status === "in_progress") {
    const holder = await findHoldingRun(ctx, taskId);
    if (holder) {
      return refused(409, {
        error: `Task is in progress in a run that may still be working it (run ${holder.runId}` +
          `${holder.worktree ? ` in ${holder.worktree.path}` : ""}): ${holder.reason}`,
        taskId,
        run: holder,
      });
    }
  }

  const setupRefusal = runSetupRefusal(ctx, options);
  if (setupRefusal) return setupRefusal;

  // Last gate: settings the request would save must still be saving over the
  // block it read. Judged read-only here so `execute/check` (and the hub, before
  // it queues) answers for it too; the save itself re-checks inside its PRD
  // transaction, which is the check that cannot be raced.
  if (saveRun) {
    const current = (task.run as RunSettings | undefined) ?? null;
    const currentVersion = savedRunVersion(current);
    if (currentVersion !== saveRun.version) return refused(409, runConflictBody(current, currentVersion));
  }

  return {
    kind: "runnable",
    taskId,
    task,
    status,
    options,
    mode: checkedMode.mode,
    ...(checkedMode.iterations !== undefined ? { iterations: checkedMode.iterations } : {}),
    ...(body.queueOnly === true ? { queueOnly: true as const } : {}),
    ...(saveRun ? { saveRun } : {}),
  };
}

/**
 * What would stop any dashboard run in this checkout before it reached a
 * task: n-dx's config changed since the last run, or the sandbox gate.
 */
function runSetupRefusal(ctx: ServerContext, options: RunOptions): ExecuteVerdict | null {
  // n-dx's config changed after the last run ended and no n-dx command wrote
  // it: `ndx work` would refuse before reading any config. Judged here so the
  // caller gets the paths and the accept action, and `execute/check` (the hub,
  // before it queues) answers for it too.
  const configRefusal = configChangedRefusal(ctx.projectDir);
  if (configRefusal) return refused(409, configRefusal);

  // Every dashboard start is unattended, and hench stops an unattended run
  // where no OS sandbox is usable. Judged here so the caller gets the file,
  // the command and the offer instead of a run that exits at once. A task
  // whose saved settings move it off the gated loop is not known here; hench
  // still decides for the run itself.
  const gate = sandboxGateFor(ctx.projectDir, { cli: readCliName(ctx.projectDir) });
  if (gate) {
    const { effective } = resolveEffectiveAgentConfigFrom(readConfigSnapshot(ctx.projectDir));
    const provider = typeof options.provider === "string" ? options.provider : effective.provider;
    if (sandboxGateApplies(effective.vendor, provider)) return refused(409, sandboxGateRefusal(gate));
  }
  return null;
}

/**
 * The hub's replay of a run that stopped between tasks for an update hold.
 *
 * Only a run this server recorded as held resumes, and it resumes without
 * `--task`: the task it started on was worked already, so pinning it again
 * would repeat a completed task or hand the loop one it had moved past.
 * The task-level checks are therefore not made; the checks every run in this
 * checkout faces still are. A held run the operator stopped meanwhile is 410,
 * which the hub forgets rather than keeps as dropped.
 */
function judgeResume(
  ctx: ServerContext,
  taskId: string,
  options: RunOptions,
  mode: { mode: RunMode; iterations?: number },
  queueOnly: boolean,
): ExecuteVerdict {
  const { heldExecutions, activeExecutions } = stateForCtx(ctx);
  const held = heldExecutions.get(taskId);
  if (!held) {
    return refused(410, { error: "This run was stopped while it was paused for an update, so it does not resume.", taskId, instance: SERVER_INSTANCE_ID });
  }
  if (!loadPRDForExecute(ctx)) return refused(404, { error: "PRD not found. Run 'rex init' first." });
  if (throttleState.paused) {
    return refused(503, { error: "New executions are paused. Resume via the throttle controls before starting new tasks." });
  }
  if (activeExecutions.has(taskId)) {
    return refused(409, { error: "Task is already being executed", runId: activeExecutions.get(taskId)!.runId, taskId });
  }
  const setupRefusal = runSetupRefusal(ctx, options);
  if (setupRefusal) return setupRefusal;
  return {
    kind: "runnable",
    taskId,
    task: { title: held.state.taskTitle },
    status: "",
    options,
    mode: mode.mode,
    ...(mode.iterations !== undefined ? { iterations: mode.iterations } : {}),
    // The boundary the run was started with holds whatever the replay says:
    // a queue run that resumed unconfined would pick unrelated PRD work.
    ...(held.request.queueOnly || queueOnly ? { queueOnly: true as const } : {}),
    resume: true,
  };
}

/**
 * POST /api/hench/execute/check — would this execute request start?
 *
 * Answers 200 with `{ ok: true }` or `{ ok: false, status, ...refusal }`,
 * where `status` and the rest are exactly what `POST /api/hench/execute`
 * would have answered. Never spawns, writes or migrates. The hub asks it
 * before it queues a request, so a refusal reaches the operator now rather
 * than as a run that silently never starts.
 *
 * Always 200 so a caller can tell a verdict from a server without this route
 * (an older child answers 404 for the path, which the hub reads as "no
 * verdict" and queues as before — never as a start).
 */
async function readExecuteBody(req: IncomingMessage, res: ServerResponse): Promise<Record<string, unknown> | undefined> {
  const body = await readJsonBody(req, res);
  if (body === undefined) return undefined;
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    errorResponse(res, 400, "Request body must be a JSON object");
    return undefined;
  }
  return body;
}

/**
 * The hub's replay of a step the desktop app asked for can meet a repository
 * that was restricted while it waited. That is refused before the body is read,
 * so it is read here, only to say which step it was. The answer is out already.
 */
async function tellStepRestricted(req: IncomingMessage, ctx: ServerContext): Promise<void> {
  const hooks = stepHooks();
  if (!hooks) return;
  try {
    const { taskId } = JSON.parse(await readBody(req)) as Record<string, unknown>;
    if (typeof taskId === "string") hooks.refused(ctx, taskId, 403, { restricted: true });
  } catch (err) {
    console.warn(`[hench] a refused start did not say which task it was for: ${errorMessage(err)}`);
  }
}

/**
 * What a start of `taskId` would be refused with, as {@link handleExecuteCheck}
 * says it, or null. For a caller inside this server. `asPending` judges a task
 * that is blocked or failing as if it were pending, for a caller that is going
 * to release it and has to know of everything else first.
 */
export async function taskExecutionRefusal(
  ctx: ServerContext, request: { taskId: string; options?: unknown }, { asPending = false }: { asPending?: boolean } = {},
): Promise<{ status: number; body: Record<string, unknown> } | null> {
  const verdict = await judgeExecuteRequest(ctx, { ...request }, { asPending });
  return verdict.kind === "refused" ? { status: verdict.status, body: verdict.body } : null;
}

async function handleExecuteCheck(req: IncomingMessage, res: ServerResponse, ctx: ServerContext): Promise<boolean> {
  const body = await readExecuteBody(req, res);
  if (body === undefined) return true;
  const verdict = await judgeExecuteRequest(ctx, body);
  if (verdict.kind === "refused") {
    jsonResponse(res, 200, { ...verdict.body, ok: false, status: verdict.status });
  } else {
    jsonResponse(res, 200, { ok: true });
  }
  return true;
}

/** POST /api/hench/execute — trigger Hench run for a specific task. */
async function handleExecute(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  const body = await readExecuteBody(req, res);
  if (body === undefined) return true;
  const outcome = await reserveAndStart(ctx, body, broadcast);
  if (outcome.kind === "migrate") return await runTreeMigration(res, ctx);
  if (body.resume === true && typeof body.taskId === "string" && outcome.status >= 400) {
    dropRefusedResume(ctx, body.taskId, outcome.body, broadcast);
  }
  jsonResponse(res, outcome.status, outcome.body);
  return true;
}

/** What an execute request came to: an answer for the client, or the consented slug migration. */
type ExecuteOutcome =
  | { kind: "migrate" }
  | { kind: "answer"; status: number; body: Record<string, unknown>; run?: SpawnedRun };

/** How long a dashboard run reads `starting` before it reads `running`: hench's preflight runs in that window. */
export const STARTING_PHASE_MS = 2000;

/** Characters of each stream {@link runEndOutput} keeps by default. */
export const RUN_END_STREAM_MAX_CHARS = 4000;

/** Characters of each stream a failed dashboard run's broadcast `error` keeps. */
const EXEC_STATE_ERROR_STREAM_CHARS = 300;

/**
 * The end of stdout for a failed run's `error`. hench prints a refusal as a
 * header followed by indented detail lines (a dirty-file list), then a closing
 * "Stopped before running." line, so keep everything from the header of the
 * last indented list on: the header survives however long the list is. A block
 * longer than {@link RUN_END_STREAM_MAX_CHARS} keeps its head. Output with no
 * indented line keeps its last {@link EXEC_STATE_ERROR_STREAM_CHARS}.
 */
export function lastStdoutBlock(stdout: string | undefined): string {
  const lines = (stdout ?? "").trimEnd().split(/\r?\n/);
  const isIndented = (line: string): boolean => /^\s+\S/.test(line);
  let last = lines.length - 1;
  while (last >= 0 && !isIndented(lines[last])) last--;
  if (last < 0) return lines.join("\n").trim().slice(-EXEC_STATE_ERROR_STREAM_CHARS);
  let header = last;
  while (header > 0 && (lines[header].trim() === "" || isIndented(lines[header]))) header--;
  return lines.slice(header).join("\n").trim().slice(0, RUN_END_STREAM_MAX_CHARS);
}

/**
 * What a finished run printed: the end of stderr, then the end of stdout, each
 * cut to `maxChars`. hench warns on stderr but prints its pre-run refusals on
 * stdout, so a warning must not hide the refusal that follows it.
 */
export function runEndOutput(stderr: string | undefined, stdout: string | undefined, maxChars = RUN_END_STREAM_MAX_CHARS): string {
  const tail = (text: string | undefined): string => (text ?? "").trim().slice(-maxChars);
  return [tail(stderr), tail(stdout)].filter(Boolean).join("\n");
}

/**
 * stderr's part of a failed run's broadcast `error`: from its last `Error`
 * line on, so the error is whole and no earlier warning leads; without one,
 * its last {@link EXEC_STATE_ERROR_STREAM_CHARS}.
 */
export function stderrReason(stderr: string): string {
  const lines = stderr.trim().split(/\r?\n/);
  let at = lines.length - 1;
  while (at >= 0 && !/^Error\b/.test(lines[at])) at--;
  if (at < 0) return stderr.trim().slice(-EXEC_STATE_ERROR_STREAM_CHARS);
  return lines.slice(at).join("\n").trim().slice(0, RUN_END_STREAM_MAX_CHARS);
}

/**
 * A failed run's output with the error that stopped it first. hench prints the
 * stopping error on stderr as an `Error ...` line, after any warnings it gave
 * on the way; quoted from the top, a warning reads as the cause. So stderr is
 * taken from its last `Error` line on (its head kept when it is long), then
 * the end of stdout. With no such line this is {@link runEndOutput}.
 */
export function runFailureOutput(stderr: string | undefined, stdout: string | undefined, maxChars = RUN_END_STREAM_MAX_CHARS): string {
  const lines = (stderr ?? "").trim().split(/\r?\n/);
  let at = lines.length - 1;
  while (at >= 0 && !/^Error\b/.test(lines[at])) at--;
  if (at < 0) return runEndOutput(stderr, stdout, maxChars);
  const error = lines.slice(at).join("\n").trim().slice(0, maxChars);
  return [error, (stdout ?? "").trim().slice(-maxChars)].filter(Boolean).join("\n");
}

/** How a dashboard-started `ndx work` process ended. `output` is {@link runEndOutput} of its two streams. */
export interface RunEnd {
  ok: boolean;
  exitCode: number | null;
  output: string;
}

/** A spawned run's two moments: `started` settles with null once it passes its starting phase, or with its end if it exits first. */
interface SpawnedRun {
  pid?: number;
  started: Promise<RunEnd | null>;
  ended: Promise<RunEnd>;
}

/** {@link startTaskExecution}'s answer; with `awaitStart`, `exited` is the end of a run that exited inside its starting phase. */
export interface ExecutionStart {
  status: number;
  body: Record<string, unknown>;
  exited?: RunEnd;
  /** Settles when the spawned run ends; absent when nothing spawned. */
  ended?: Promise<RunEnd>;
}

/**
 * Start a run on `taskId` exactly as `POST /api/hench/execute` would, for a
 * caller inside this server: an approved Sidecar `start_work` card. Answers
 * what the route would have answered — 202 with the run, or the refusal.
 * Never migrates the tree: that consent belongs to the operator's button.
 *
 * `awaitStart` opts in to waiting out the run's starting phase, where hench's
 * preflight refuses a dirty tree or a missing task: a run that exits inside it
 * comes back as `exited`. The route itself still answers 202 at once.
 */
export async function startTaskExecution(
  ctx: ServerContext,
  request: { taskId: string; options?: unknown },
  broadcast?: WebSocketBroadcaster,
  {
    awaitStart = false,
    startingPhaseMs = STARTING_PHASE_MS,
    exclusiveCheckout = false,
  }: { awaitStart?: boolean; startingPhaseMs?: number; exclusiveCheckout?: boolean } = {},
): Promise<ExecutionStart> {
  const outcome = await reserveAndStart(ctx, { taskId: request.taskId, options: request.options }, broadcast, startingPhaseMs, exclusiveCheckout);
  // Unreachable without `migrateSlugs` in the body, which this request never carries.
  if (outcome.kind === "migrate") throw new Error("startTaskExecution never migrates the PRD tree");
  const answer: ExecutionStart = { status: outcome.status, body: outcome.body };
  if (!outcome.run) return answer;
  answer.ended = outcome.run.ended;
  if (awaitStart) {
    const exited = await outcome.run.started;
    if (exited) answer.exited = exited;
  }
  return answer;
}

/**
 * Another task this server is starting or running in this checkout. Read
 * synchronously, so a caller that checks it and reserves in the same tick
 * cannot interleave with another start.
 */
function checkoutHolder(state: HenchWorkspaceState, taskId: string): { taskId: string; phase: "starting" | "running" } | null {
  for (const other of state.startingTasks) if (other !== taskId) return { taskId: other, phase: "starting" };
  for (const other of state.activeExecutions.keys()) if (other !== taskId) return { taskId: other, phase: "running" };
  return null;
}

/**
 * Reserve the task before the first await: the checks await claims, the run
 * holder and the context file, and a second request for the same task
 * arriving meanwhile would otherwise pass them too and spawn a second run.
 * Released on every exit; once spawned, activeExecutions holds it.
 *
 * Every start reserves in its workspace's `startingTasks`, so the reservation
 * is per workspace as well as per task. With `exclusiveCheckout` (a Sidecar
 * work card) the start is refused while any other task is starting or running
 * from this server in the checkout: the caller's own check awaited the
 * worktree list, and two cards approved together both passed it.
 */
/**
 * The hub's replay of a held run was refused or could not spawn. The hub does
 * not offer it again (it records it dropped), so the held record goes, and the
 * run views show it failed with the reason rather than paused for ever. A run
 * of the task in flight keeps its own state.
 */
function dropRefusedResume(
  ctx: ServerContext,
  taskId: string,
  refusal: Record<string, unknown>,
  broadcast: WebSocketBroadcaster | undefined,
): void {
  const { heldExecutions, activeExecutions } = stateForCtx(ctx);
  const held = heldExecutions.get(taskId);
  if (!held) return;
  heldExecutions.delete(taskId);
  if (activeExecutions.has(taskId)) return;
  const reason = typeof refusal.error === "string" && refusal.error ? refusal.error : "The paused run could not resume";
  const failed: TaskExecutionStatus = {
    ...held.state,
    status: "failed",
    finishedAt: new Date().toISOString(),
    error: reason,
  };
  broadcastExecState(broadcast, failed);
  appendLog(ctx, {
    timestamp: failed.finishedAt!,
    event: "task_execution_failed",
    itemId: taskId,
    detail: `"${held.state.taskTitle}" did not resume after the update: ${reason}`,
  });
}

async function reserveAndStart(
  ctx: ServerContext,
  body: Record<string, unknown>,
  broadcast?: WebSocketBroadcaster,
  startingPhaseMs = STARTING_PHASE_MS,
  exclusiveCheckout = false,
): Promise<ExecuteOutcome> {
  // Checked before anything is awaited, so a delete that reserved the
  // worktree first is never raced (worktree-removal-guard.ts).
  if (worktreeRemovalInProgress(ctx.projectDir)) {
    return { kind: "answer", status: 409, body: { error: "This worktree is being deleted; a run cannot start in it." } };
  }
  const state = stateForCtx(ctx);
  const { startingTasks } = state;
  const taskId = typeof body.taskId === "string" && body.taskId ? body.taskId : null;
  if (taskId) {
    if (startingTasks.has(taskId)) return { kind: "answer", status: 409, body: alreadyStarting(taskId) };
    const holder = exclusiveCheckout ? checkoutHolder(state, taskId) : null;
    if (holder) {
      return {
        kind: "answer",
        status: 409,
        body: {
          error: `task ${holder.taskId} is already ${holder.phase} in this checkout, and two runs in one checkout collide; ` +
            "run the task in a worktree of its own or wait for that run to end",
          taskId: holder.taskId,
        },
      };
    }
    startingTasks.add(taskId);
  }
  const runsDir = runsDirOf(ctx);
  startsInFlight.set(runsDir, (startsInFlight.get(runsDir) ?? 0) + 1);
  try {
    const outcome = await startExecution(ctx, body, broadcast, startingPhaseMs);
    if (taskId && outcome.kind === "answer") {
      if (outcome.run) stepHooks()?.started(ctx, taskId, broadcast, outcome.run);
      else stepHooks()?.refused(ctx, taskId, outcome.status, outcome.body);
    }
    return outcome;
  } finally {
    if (taskId) startingTasks.delete(taskId);
    const left = (startsInFlight.get(runsDir) ?? 1) - 1;
    if (left > 0) startsInFlight.set(runsDir, left);
    else startsInFlight.delete(runsDir);
  }
}

/** Execute requests between their first check and their spawn, by runs directory. */
const startsInFlight = new Map<string, number>();

/**
 * Whether this server is starting or running a task in the project at
 * `projectDir`. Covers the window before a run's record is on disk, which a
 * read of the runs directory cannot see.
 */
export function hasExecutionInFlight(projectDir: string): boolean {
  const runsDir = runsDirOf({ projectDir });
  if ((startsInFlight.get(runsDir) ?? 0) > 0) return true;
  return (workspaceStates.get(runsDir)?.activeExecutions.size ?? 0) > 0;
}

/** Whether a start of `taskId` has arrived in this workspace and is not spawned or refused yet. */
export function isTaskStarting(ctx: ServerContext, taskId: string): boolean {
  return stateForCtx(ctx).startingTasks.has(taskId);
}

/**
 * Dashboard executions this server is starting or running, across every
 * workspace it serves — what `GET /api/live-work` reports as `runs`. A task
 * that is both reserved and spawned counts once; a start that names no task
 * still counts while it is between its checks and its spawn.
 */
export function dashboardRunsInFlight(): number {
  let total = 0;
  for (const [runsDir, state] of workspaceStates) {
    const tasks = new Set(state.startingTasks);
    for (const [taskId, entry] of state.activeExecutions) {
      if (entry.state.status === "running" || entry.state.status === "starting") tasks.add(taskId);
    }
    total += tasks.size + Math.max(0, (startsInFlight.get(runsDir) ?? 0) - state.startingTasks.size);
  }
  return total;
}

/** Remove a run's context-notes file in the background, warning when it cannot be. */
function removeContextFile(contextFile: Awaited<ReturnType<typeof writeContextNotesFile>> | null): void {
  contextFile?.remove().catch((err: unknown) => {
    console.warn(`[hench] could not remove context file ${contextFile.path}: ${(err as Error).message}`);
  });
}

/**
 * Take a `saveRun` block back off the task when the start it was saved for
 * never spawned. Best effort: the clear goes through the same versioned save,
 * so a block someone else saved in the meantime is left alone (409), and a
 * failure is logged rather than replacing the spawn error the caller reports.
 */
async function revertSavedRun(
  ctx: ServerContext,
  taskId: string,
  version: string,
  broadcast?: WebSocketBroadcaster,
): Promise<void> {
  try {
    const reverted = await writeTaskRun(ctx, taskId, { run: undefined, version }, broadcast);
    if (!reverted.ok) {
      console.warn(`[hench] could not take the saved run settings off ${taskId} after a failed start: ${String(reverted.body.error)}`);
    }
  } catch (err) {
    console.warn(`[hench] could not take the saved run settings off ${taskId} after a failed start: ${(err as Error).message}`);
  }
}

/** The checks and spawn behind `POST /api/hench/execute`, run while the task is reserved. */
async function startExecution(
  ctx: ServerContext,
  body: Record<string, unknown>,
  broadcast: WebSocketBroadcaster | undefined,
  startingPhaseMs: number,
): Promise<ExecuteOutcome> {
  const { activeExecutions, executionMetrics, processMemoryTracker, heldExecutions } = stateForCtx(ctx);
  const verdict = await judgeExecuteRequest(ctx, body, { holdsReservation: true });
  if (verdict.kind === "refused") return { kind: "answer", status: verdict.status, body: verdict.body };
  if (verdict.kind === "migrate") return verdict;
  // How many tasks this one request works through, judged above with the rest
  // of the request so `execute/check` answers for it too. Every mode starts on
  // this task; the modes that continue past it autoselect from there. A
  // resumed run starts unpinned (judgeResume).
  const { taskId, task, status, options, mode, iterations, queueOnly, saveRun, resume } = verdict;

  // Go through the `ndx` orchestrator's `work` command rather than spawning
  // hench directly. `ndx work` forwards flags straight to `hench run` (see
  // handleWork in packages/core/cli.js) but also does the vendor-config
  // validation "Start Working" needs — and, critically, resolveNdxBin has a
  // cross-install resolution ladder over this server's own install (the
  // NDX_CLI_PATH and N_DX_CLI_PATH env vars set by the launching CLI, this
  // server's module graph, the sibling core package, then PATH; see
  // own-cli.ts) and never looks under the analyzed project. The hench-specific
  // equivalent this replaced (`<projectDir>/node_modules/.bin/hench`,
  // falling back to `<projectDir>/packages/hench/dist/cli/index.js`) only
  // works for the n-dx monorepo dogfooding itself — every other analyzed
  // project has no packages/hench directory, so "Start Working" failed
  // immediately with MODULE_NOT_FOUND.
  const { bin: binPath, args: prefixArgs } = resolveNdxBin(ctx);
  // Pass --reset-deferred when executing a deferred task so hench resets it to pending before running
  const resetDeferred = resetsDeferred(status);
  // contextNotes travels in a file of its own, removed when the run ends.
  const contextFile = options.contextNotes ? await writeContextNotesFile(options.contextNotes) : null;
  // Argv, never a shell: each flag is one `--flag` / `--flag=value` word from
  // the allow-list, and values were refused if they started with '-'.
  // The same builder prints the Prepare task modal's command line, and the run
  // mode goes through it rather than being appended here — one place knows how
  // to turn a dashboard request into `ndx work` argv.
  const workArgs = workCommandArgs({
    taskId,
    options,
    dir: ctx.projectDir,
    contextFile: contextFile?.path,
    taskStatus: status,
    mode,
    iterations,
    ...(queueOnly ? { queueOnly } : {}),
    ...(resume ? { unpinned: true } : {}),
  });
  const binArgs = [...prefixArgs, ...workArgs];

  // Generate a run ID for tracking (hench will generate its own, but we
  // need one to correlate the response before the process starts writing)
  const runId = `exec-${Date.now().toString(36)}`;
  const taskTitle = task.title as string;

  // Build initial execution state
  const execState: TaskExecutionStatus = {
    taskId,
    taskTitle,
    runId,
    status: "starting",
    startedAt: new Date().toISOString(),
    resetDeferred,
    mode,
    ...(iterations !== undefined ? { iterations } : {}),
  };

  // Every gate has passed and everything the spawn needs is ready, so only now
  // are the request's settings written on the task — a start the gates refuse
  // leaves the task's block and the working tree as they were. The spawned
  // `ndx work` reads the task after this returns, so the run uses what was just
  // saved. The task is still reserved (startingTasks), so no second start can
  // slip in between the gates and the write.
  let savedVersion: string | null = null;
  if (saveRun) {
    const written = await writeTaskRun(ctx, taskId, saveRun, broadcast);
    if (!written.ok) {
      removeContextFile(contextFile);
      return { kind: "answer", status: written.status, body: written.body };
    }
    savedVersion = written.version;
  }

  // The desktop app's own part of a step it asked for: its save point, made
  // only now because a start can have waited in the hub's queue for hours.
  // From its answer to the spawn below nothing is awaited.
  const heldBack = await stepHooks()?.beforeStart(ctx, taskId);
  if (heldBack) {
    removeContextFile(contextFile);
    if (savedVersion !== null) await revertSavedRun(ctx, taskId, savedVersion, broadcast);
    return { kind: "answer", ...heldBack };
  }

  // Spawn hench process with streaming stdout so the UI can show live output.
  // A spawn that throws (rather than rejecting `done`) is answered here, so the
  // operator gets the reason, the context file does not outlive the request,
  // and the settings saved above for this start are taken off the task again.
  // The run stops between tasks for the hub's update hold and records that in
  // its own outcome file (server/update-hold.ts).
  const holdable = holdableRun();
  const spawned = attempt(() => spawnManaged(binPath, binArgs, {
    cwd: ctx.projectDir,
    stdio: "pipe",
    windowsHide: true,
    env: { ...process.env, ...holdable.env },
    // A server killed outright runs no shutdown; `ndx work` then stops its own tree.
    parentWatch: true,
    onStdout(text) {
      const entry = activeExecutions.get(taskId);
      if (!entry) return;

      let changed = false;

      // Extract tok/s metric — use the LAST match in the chunk (most recent
      // turn wins when multiple turns arrive in one I/O buffer).
      const tokMatches = [...text.matchAll(TOK_PER_SEC_RE)];
      if (tokMatches.length > 0) {
        const last = tokMatches[tokMatches.length - 1];
        entry.state.tokensPerSecond = parseFloat(last[1]);
        changed = true;
      }

      // Broadcast the last non-blank, non-metric line as a live status hint.
      // Filter out tok/s lines so the metric only appears in the dedicated badge.
      const lastLine = text
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !TOK_PER_SEC_LINE_RE.test(l))
        .at(-1);
      if (lastLine) {
        entry.state.lastOutput = lastLine;
        changed = true;
      }

      if (changed) {
        broadcastExecState(broadcast, { ...entry.state });
      }
    },
  }));
  if (!spawned.ok) {
    removeContextFile(contextFile);
    if (savedVersion !== null) await revertSavedRun(ctx, taskId, savedVersion, broadcast);
    return {
      kind: "answer",
      status: 500,
      body: { error: `Could not start '${readCliName(ctx.projectDir)} work': ${spawned.error.message}` },
    };
  }
  const handle = spawned.value;

  // A resumed run is under way: nothing is held for its task any more.
  if (resume) heldExecutions.delete(taskId);

  // Track active execution
  activeExecutions.set(taskId, { runId, handle, state: execState });

  // Register with execution metrics (uses PID when available, 0 until spawned)
  executionMetrics.taskStarted(taskId, taskTitle, handle.pid ?? 0);

  // Broadcast initial state
  broadcastExecState(broadcast, execState);

  // Each settles once: whichever of the timer and the exit comes first decides `started`.
  let settleStarted!: (end: RunEnd | null) => void;
  let settleEnded!: (end: RunEnd) => void;
  const run: SpawnedRun = {
    pid: handle.pid,
    started: new Promise((resolve) => { settleStarted = resolve; }),
    ended: new Promise((resolve) => { settleEnded = resolve; }),
  };
  const finish = (end: RunEnd): void => {
    settleStarted(end);
    settleEnded(end);
  };

  // Transition to "running" after a short delay (hench takes a moment to initialize)
  setTimeout(() => {
    const entry = activeExecutions.get(taskId);
    if (entry && entry.state.status === "starting") {
      entry.state.status = "running";
      broadcastExecState(broadcast, { ...entry.state });
    }
    settleStarted(null);
  }, startingPhaseMs);

  // Handle process completion
  handle.done
    .then((result) => {
      // Read (and removed) whatever became of the run, before anything else.
      const outcome = holdable.takeOutcome();
      const entry = activeExecutions.get(taskId);
      if (entry) {
        // exitCode alone used to be treated as the sole success signal, but
        // `hench run --auto` (what `ndx work` spawns) exits 0 even when the
        // task run itself failed — its iteration loop only throws for truly
        // unexpected errors; a task ending in failed/timeout/budget_exceeded
        // status is a graceful stop, logged and then a normal return. That
        // made a failed run show up here as "completed" with a green check,
        // and its last stdout line (e.g. "Stopping after 1 iteration(s) due
        // to failed status.") displayed as if it were a routine completion
        // detail. Fixed at the source too (see run.ts's `process.exitCode`
        // assignment on that path) so exitCode is correct now, but keep
        // this non-zero check as the actual success signal rather than
        // re-deriving it from stdout text.
        const isSuccess = result.exitCode === 0;
        // Stopped between tasks for the hub's update hold: neither failed nor
        // done. Kept, with what is left, for the hub to put back at the head
        // of its queue (`execute/held/take`).
        const held = isSuccess ? heldOutcomeFor(outcome, mode, iterations) : null;
        entry.state.status = held ? "held" : isSuccess ? "completed" : "failed";
        entry.state.finishedAt = new Date().toISOString();
        entry.state.exitCode = result.exitCode;
        if (held) {
          entry.state.remaining = held.remaining;
          heldExecutions.set(taskId, {
            state: entry.state,
            request: {
              heldId: randomUUID(),
              workspace: ctx.workspace ?? null,
              taskId,
              options,
              ...resumeMode(held.remaining),
              ...(queueOnly ? { queueOnly } : {}),
            },
            acknowledged: false,
          });
          appendLog(ctx, {
            timestamp: entry.state.finishedAt,
            event: "task_execution_held",
            itemId: taskId,
            detail: `"${taskTitle}" paused for an update; ${held.remaining === null ? "the loop" : `${held.remaining} task(s)`} resume once it is installed`,
          });
        }
        const lastOutLine = result.stdout
          ? result.stdout.split("\n").filter((l) => l.trim()).at(-1)
          : undefined;
        if (!isSuccess) {
          // hench logs most failure reasons on stdout (info()), but warns on
          // stderr and refuses on stdout, so when stderr has text keep the end
          // of each stream: a warning must not hide the refusal. With stderr
          // empty, the last meaningful stdout line is the reason.
          entry.state.error = (result.stderr?.trim()
            ? [stderrReason(result.stderr), lastStdoutBlock(result.stdout)]
                .filter(Boolean)
                .join("\n")
            : lastOutLine)
            || "Task run failed";
          // hench refused inside the run because n-dx's config changed since
          // the last run (a later task of a loop, or a write that raced the
          // start check): say so in full, and carry the paths, so the viewer
          // can offer Accept changes as it does for a refused start.
          const configChanged = configChangedFromRunOutput(`${result.stderr ?? ""}\n${result.stdout ?? ""}`);
          if (configChanged) {
            entry.state.error = configChanged.message;
            entry.state.configChanged = { paths: configChanged.paths };
          }
          // hench stopped the run at the sandbox gate (a task whose saved
          // settings the start check could not see, or a start that raced the
          // setting): say what the gate is and carry where the switch lives,
          // so the viewer offers the change as it does for a refused start.
          if (isSandboxGateOutput(result.stderr ?? "")) {
            const gate = sandboxGateFor(ctx.projectDir, { cli: readCliName(ctx.projectDir) });
            if (gate) {
              entry.state.error = `${sandboxGateMessage(gate)} ${sandboxGateHint(gate)}`;
              entry.state.sandboxGate = gate;
            }
          }
          appendLog(ctx, {
            timestamp: entry.state.finishedAt,
            event: "task_execution_failed",
            itemId: taskId,
            detail: `"${taskTitle}" failed (exit ${result.exitCode}): ${
              runFailureOutput(result.stderr, result.stdout, 1000) || "no output captured"
            }`,
          });
        }
        if (lastOutLine) entry.state.lastOutput = lastOutLine;
        broadcastExecState(broadcast, { ...entry.state });
      }
      processMemoryTracker.markCompleted(taskId);
      executionMetrics.taskCompleted(taskId);
      activeExecutions.delete(taskId);
      finish({ ok: result.exitCode === 0, exitCode: result.exitCode, output: runEndOutput(result.stderr, result.stdout) });
    })
    .catch((err) => {
      const entry = activeExecutions.get(taskId);
      if (entry) {
        entry.state.status = "failed";
        entry.state.finishedAt = new Date().toISOString();
        entry.state.error = errorMessage(err);
        broadcastExecState(broadcast, { ...entry.state });
        appendLog(ctx, {
          timestamp: entry.state.finishedAt,
          event: "task_execution_failed",
          itemId: taskId,
          detail: `"${taskTitle}" failed to run: ${entry.state.error}`,
        });
      }
      processMemoryTracker.markCompleted(taskId);
      executionMetrics.taskCompleted(taskId);
      activeExecutions.delete(taskId);
      finish({ ok: false, exitCode: null, output: errorMessage(err) });
    })
    .finally(() => {
      // A run whose end could not be read leaves no outcome file behind.
      holdable.takeOutcome();
      contextFile?.remove().catch((err: unknown) => {
        console.warn(`[hench] could not remove context file ${contextFile.path}: ${(err as Error).message}`);
      });
    });

  // Return immediately with tracking info, echoing the options the run got.
  return {
    kind: "answer",
    run,
    status: 202,
    body: {
      runId,
      taskId,
      taskTitle,
      status: "started",
      options,
      mode,
      ...(iterations !== undefined ? { iterations } : {}),
    },
  };
}

/**
 * Dashboard-started executions of the workspace served from `projectDir`,
 * as `GET /api/hench/execute/status` reports them. Never creates state for a
 * workspace that has none.
 */
export function dashboardExecutionsFor(projectDir: string): TaskExecutionStatus[] {
  const state = workspaceStates.get(runsDirOf({ projectDir }));
  return state ? Array.from(state.activeExecutions.values(), (entry) => ({ ...entry.state })) : [];
}

/** GET /api/hench/execute/status — return status of all active executions. */
function handleExecuteStatus(res: ServerResponse, runsDir: string): boolean {
  const { activeExecutions, heldExecutions } = stateFor(runsDir);
  const executions: TaskExecutionStatus[] = [];
  for (const entry of activeExecutions.values()) {
    executions.push({ ...entry.state });
  }
  // Paused for an update: listed with status `held`, so the run views show it
  // paused. The hub counts only `starting` and `running`.
  for (const held of heldExecutions.values()) {
    if (!activeExecutions.has(held.state.taskId)) executions.push({ ...held.state });
  }
  jsonResponse(res, 200, { executions });
  return true;
}

/** GET /api/hench/execute/status/:taskId — return status of a specific task execution. */
function handleExecuteStatusForTask(taskId: string, res: ServerResponse, runsDir: string): boolean {
  const { activeExecutions, heldExecutions } = stateFor(runsDir);
  const state = activeExecutions.get(taskId)?.state ?? heldExecutions.get(taskId)?.state;
  jsonResponse(res, 200, { execution: state ? { ...state } : null });
  return true;
}

// ── Health monitoring ─────────────────────────────────────────────────

/**
 * Heartbeat interval expected from the agent (matches hench heartbeat writer).
 * Used to compute missedHeartbeats and heartbeatStatus.
 */
const HEARTBEAT_INTERVAL_MS = 30_000;

/** Warning threshold: flag as "warning" after 2 missed heartbeats (60s). */
const HEARTBEAT_WARNING_MS = HEARTBEAT_INTERVAL_MS * 2;

/** Unresponsive threshold: flag as "unresponsive" after 4 missed heartbeats (120s). */
const HEARTBEAT_UNRESPONSIVE_MS = HEARTBEAT_INTERVAL_MS * 4;

export type HeartbeatStatus = "healthy" | "warning" | "unresponsive" | "unknown";

/** Compute heartbeat health from time since last activity. */
function computeHeartbeatStatus(
  lastActivityMs: number | null,
  nowMs: number,
): { status: HeartbeatStatus; missedHeartbeats: number } {
  if (lastActivityMs == null) {
    return { status: "unknown", missedHeartbeats: 0 };
  }
  const elapsed = nowMs - lastActivityMs;
  const missedHeartbeats = Math.max(0, Math.floor(elapsed / HEARTBEAT_INTERVAL_MS));

  let status: HeartbeatStatus;
  if (elapsed < HEARTBEAT_WARNING_MS) {
    status = "healthy";
  } else if (elapsed < HEARTBEAT_UNRESPONSIVE_MS) {
    status = "warning";
  } else {
    status = "unresponsive";
  }
  return { status, missedHeartbeats };
}

/** One worktree's runs, for the routes that sweep every worktree and the Sidecar Diagnose run lens. */
export interface RunTarget {
  /** The project directory in this worktree: its root, or the served project's subdirectory of it. */
  root: string;
  runsDir: string;
  /** Absent outside a git repository, where the served directory is the only target. */
  worktree?: RunWorktree;
  /** The worktree this server serves. */
  served: boolean;
}

/** Every worktree of the repository, or the served directory alone outside one. */
export async function resolveRunTargets(ctx: ServerContext): Promise<RunTarget[]> {
  const sources = await resolveRunSources(ctx);
  return sources.length > 0
    ? sources.map((s) => ({ root: s.root, runsDir: s.runsDir, worktree: s.worktree, served: s.served }))
    : [{ root: ctx.projectDir, runsDir: runsDirOf(ctx), served: true }];
}

/** Judge a run against its worktree's lock files and this dashboard's children, read now. */
export function judgeRunInTarget(target: RunTarget, run: Record<string, unknown>, now: number) {
  const liveLocks = collectLiveLocks(locksDirOf(resolveLayout(target.root).henchDir));
  return judgeRunLiveness(livenessInputOf(run), { liveLocks, now }, dashboardExecutionsFor(target.root));
}

/**
 * GET /api/hench/runs/health — detect stale "running" runs.
 *
 * Covers every worktree of the repository (the served directory alone outside
 * one). Reports the recorded pid's liveness next to the heartbeat age so a
 * viewer can tell a slow run (old heartbeat, pid alive) from a dead one (pid
 * gone), and the liveness verdict hench would reach (`run-liveness.ts`),
 * judged against that worktree's own lock files.
 */
async function handleRunsHealth(rc: RouteContext): Promise<boolean> {
  const targets = await resolveRunTargets(rc.ctx);

  const now = Date.now();
  const shortTitles = shortTitlesById(rc.ctx.rexDir);
  const runningRuns: Array<{
    id: string;
    taskId: string;
    taskTitle: string;
    taskShortTitle?: string;
    startedAt: string;
    lastActivityAt?: string;
    stale: boolean;
    staleSinceMs?: number;
    /** Recorded hench pid; absent on records written before the field existed. */
    pid?: number;
    /** Recorded vendor CLI pid; absent between spawns and on the API provider. */
    vendorPid?: number;
    /** Whether `pid` is still alive. `null` = no pid recorded, i.e. unknown — not dead. */
    pidAlive: boolean | null;
    liveness: RunLiveness;
    livenessReason: string;
    canEnd: boolean;
    /** The worktree the run file was read from; absent outside a git repository. */
    worktree?: RunWorktree;
  }> = [];

  for (const target of targets) {
    let files: string[];
    try {
      files = readdirSync(target.runsDir);
    } catch {
      continue;
    }
    const executions = dashboardExecutionsFor(target.root);
    const liveLocks = collectLiveLocks(locksDirOf(resolveLayout(target.root).henchDir));

    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      const id = file.replace(/\.json$/, "");
      const run = loadRunFile(target.runsDir, id);
      if (!run || run.status !== "running") continue;

      const lastActivity = run.lastActivityAt as string | undefined;
      const lastActivityMs = lastActivity ? new Date(lastActivity).getTime() : null;
      const stale = isRunStale(lastActivity, now);
      const pid = typeof run.pid === "number" ? run.pid : undefined;
      const verdict = judgeRunLiveness(livenessInputOf(run), { liveLocks, now }, executions);

      runningRuns.push({
        id: run.id as string,
        taskId: run.taskId as string,
        taskTitle: run.taskTitle as string,
        ...(shortTitles.has(run.taskId as string) ? { taskShortTitle: shortTitles.get(run.taskId as string) } : {}),
        startedAt: run.startedAt as string,
        lastActivityAt: lastActivity,
        stale,
        staleSinceMs: lastActivityMs != null ? Math.max(0, now - lastActivityMs) : undefined,
        pid,
        vendorPid: typeof run.vendorPid === "number" ? run.vendorPid : undefined,
        pidAlive: pid != null ? isPidAlive(pid) : null,
        liveness: verdict.liveness,
        livenessReason: verdict.reason,
        canEnd: verdict.canEnd,
        ...(target.worktree ? { worktree: target.worktree } : {}),
      });
    }
  }

  jsonResponse(rc.res, 200, {
    activeRuns: runningRuns.length,
    staleRuns: runningRuns.filter((r) => r.stale).length,
    liveness: summarizeLiveness(runningRuns),
    runs: runningRuns,
  });
  return true;
}

/** POST /api/hench/runs/:id/mark-stuck — mark a stuck run as failed. */
function handleMarkStuck(
  runId: string,
  res: ServerResponse,
  runsDir: string,
  onStatusInvalidate?: () => void,
): boolean {
  const run = isValidRunId(runId) ? loadRunFile(runsDir, runId) : null;
  if (!run) {
    errorResponse(res, 404, `Run "${runId}" not found`);
    return true;
  }

  if (run.status !== "running") {
    errorResponse(res, 409, `Run is "${run.status}", not "running". Cannot mark as stuck.`);
    return true;
  }

  const ended = endedRunRecord(run, MARK_STUCK_REASON);
  try {
    writeRunFileAtomic(runsDir, runId, ended);
  } catch (err) {
    errorResponse(res, 500, `Failed to update run: ${errorMessage(err)}`);
    return true;
  }

  // Invalidate status cache so sidebar shows updated active/stale counts
  onStatusInvalidate?.();

  jsonResponse(res, 200, { id: runId, status: "failed", markedStuckAt: ended.finishedAt });
  return true;
}

// ── Reconciliation ────────────────────────────────────────────────────

/** One running run considered by `POST /api/hench/runs/reconcile`. */
interface ReconcileOutcome {
  runId: string;
  taskId: string;
  taskTitle: string;
  /** The verdict the decision rests on — re-judged just before writing, when it got that far. */
  liveness: RunLiveness;
  reason: string;
  /** Whether the run qualified to be ended. */
  eligible: boolean;
  /** Whether the run file was rewritten (always false for a dry run). */
  ended: boolean;
  /** Why an eligible run was left alone at write time: it finished, or its verdict changed. */
  skipped?: string;
  /** The write failed; the run file is unchanged. */
  error?: string;
}

/** One worktree's share of a reconcile response. */
interface ReconcileWorktreeResult {
  /** Absent outside a git repository. */
  worktree?: RunWorktree;
  runsDir: string;
  outcomes: ReconcileOutcome[];
}

/**
 * POST /api/hench/runs/reconcile — end running runs no process is executing,
 * in every worktree of the repository.
 *
 * Ends runs whose verdict is `orphaned`; `unknown` only with `includeUnknown`;
 * never `live` or `foreign`. Never signals a process — it only rewrites run
 * records whose owner is already gone, each in its own worktree's
 * `.hench/runs/`, atomically, in the shape {@link endedRunRecord} defines.
 * Never touches a PRD.
 *
 * Each run is re-read and re-judged immediately before its write, so a run
 * that came back to life after the sweep (or after a dry run) is left alone.
 *
 * Body (all optional):
 * - `dryRun`         — report what would end; write nothing.
 * - `includeUnknown` — also end runs whose liveness could not be determined.
 * - `runIds`         — only consider these run ids.
 */
async function handleReconcile(rc: RouteContext): Promise<boolean> {
  let body: unknown = {};
  try {
    const raw = await readBody(rc.req, rc.res);
    if (raw.trim()) body = JSON.parse(raw);
  } catch {
    if (!rc.res.headersSent) errorResponse(rc.res, 400, "Request body must be JSON");
    return true;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    errorResponse(rc.res, 400, "Request body must be a JSON object");
    return true;
  }
  const opts = body as Record<string, unknown>;
  if (opts.runIds !== undefined && !(Array.isArray(opts.runIds) && opts.runIds.every((id) => typeof id === "string"))) {
    errorResponse(rc.res, 400, "runIds must be an array of run id strings");
    return true;
  }

  const dryRun = opts.dryRun === true;
  const includeUnknown = opts.includeUnknown === true;
  const runIdFilter = Array.isArray(opts.runIds) ? new Set(opts.runIds as string[]) : null;
  const endable = (liveness: RunLiveness): boolean =>
    liveness === "orphaned" || (includeUnknown && liveness === "unknown");

  const now = Date.now();
  const groups: ReconcileWorktreeResult[] = [];
  const verdicts: Array<{ liveness: RunLiveness }> = [];

  for (const target of await resolveRunTargets(rc.ctx)) {
    const group: ReconcileWorktreeResult = {
      ...(target.worktree ? { worktree: target.worktree } : {}),
      runsDir: target.runsDir,
      outcomes: [],
    };
    groups.push(group);

    let files: string[];
    try {
      files = readdirSync(target.runsDir);
    } catch {
      continue;
    }
    const liveLocks = collectLiveLocks(locksDirOf(resolveLayout(target.root).henchDir));
    const executions = dashboardExecutionsFor(target.root);

    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      const id = file.slice(0, -".json".length);
      if (runIdFilter && !runIdFilter.has(id)) continue;
      const run = loadRunFile(target.runsDir, id);
      if (!run || run.status !== "running") continue;

      const verdict = judgeRunLiveness(livenessInputOf(run), { liveLocks, now }, executions);
      verdicts.push(verdict);
      const outcome: ReconcileOutcome = {
        runId: id,
        taskId: typeof run.taskId === "string" ? run.taskId : "",
        taskTitle: typeof run.taskTitle === "string" ? run.taskTitle : "",
        liveness: verdict.liveness,
        reason: verdict.reason,
        eligible: endable(verdict.liveness),
        ended: false,
      };
      group.outcomes.push(outcome);
      if (outcome.eligible && !dryRun) endIfStillEndable(target, id, outcome, endable);
    }
  }

  const all = groups.flatMap((g) => g.outcomes);
  const ended = all.filter((o) => o.ended).length;
  if (ended > 0) rc.onStatusInvalidate?.();

  jsonResponse(rc.res, 200, {
    dryRun,
    includeUnknown,
    ended,
    eligible: all.filter((o) => o.eligible).length,
    failed: all.filter((o) => o.error !== undefined).length,
    worktrees: groups,
    liveness: summarizeLiveness(verdicts),
    timestamp: new Date(now).toISOString(),
  });
  return true;
}

/**
 * Re-read the run and re-judge it with fresh lock files and dashboard
 * children; end it only if it is still running and still endable. Updates
 * `outcome` in place with what happened.
 */
function endIfStillEndable(
  target: RunTarget,
  id: string,
  outcome: ReconcileOutcome,
  endable: (liveness: RunLiveness) => boolean,
): void {
  const fresh = loadRunFile(target.runsDir, id);
  if (!fresh || fresh.status !== "running") {
    outcome.skipped = `Run is no longer running (status "${String(fresh?.status ?? "missing")}").`;
    return;
  }
  const now = Date.now();
  const verdict = judgeRunInTarget(target, fresh, now);
  outcome.liveness = verdict.liveness;
  outcome.reason = verdict.reason;
  if (!endable(verdict.liveness)) {
    outcome.eligible = false;
    outcome.skipped = `Verdict changed to "${verdict.liveness}" before the write.`;
    return;
  }
  try {
    writeRunFileAtomic(target.runsDir, id, endedRunRecord(fresh, verdict.reason, now));
    outcome.ended = true;
  } catch (err) {
    outcome.error = errorMessage(err);
  }
}

// ── Heartbeat monitor ─────────────────────────────────────────────────

/**
 * Start a periodic heartbeat monitor that scans for unresponsive running tasks
 * and broadcasts alerts via WebSocket.
 *
 * The monitor runs every 30 seconds and broadcasts:
 * - `hench:heartbeat-alert` when a task transitions to "warning" or "unresponsive"
 * - `hench:heartbeat-status` with a summary of all running task heartbeats
 *
 * Call this once at server startup. The timer is unref'd so it won't prevent
 * process exit.
 */
export function startHeartbeatMonitor(
  runsDir: string,
  broadcast: WebSocketBroadcaster,
): void {
  // Track previously-alerted runs to only broadcast on transitions
  const alertedRuns = new Map<string, HeartbeatStatus>();

  const timer = setInterval(() => {
    let files: string[];
    try {
      files = readdirSync(runsDir);
    } catch {
      return; // runs dir may not exist yet
    }

    const now = Date.now();
    const alerts: Array<{
      runId: string;
      taskId: string;
      taskTitle: string;
      heartbeatStatus: HeartbeatStatus;
      missedHeartbeats: number;
      lastActivityAt?: string;
    }> = [];

    const activeRunIds = new Set<string>();

    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      const id = file.replace(/\.json$/, "");
      const run = loadRunFile(runsDir, id);
      if (!run || run.status !== "running") continue;

      activeRunIds.add(id);

      const lastActivity = run.lastActivityAt as string | undefined;
      const lastActivityMs = lastActivity ? new Date(lastActivity).getTime() : null;
      const hb = computeHeartbeatStatus(lastActivityMs, now);

      // Only alert on transitions to warning or unresponsive
      const previousStatus = alertedRuns.get(id);
      if (
        hb.status !== "healthy" &&
        hb.status !== "unknown" &&
        hb.status !== previousStatus
      ) {
        alerts.push({
          runId: run.id as string,
          taskId: run.taskId as string,
          taskTitle: run.taskTitle as string,
          heartbeatStatus: hb.status,
          missedHeartbeats: hb.missedHeartbeats,
          lastActivityAt: lastActivity,
        });
      }

      alertedRuns.set(id, hb.status);
    }

    // Clean up stale entries from alertedRuns
    for (const id of alertedRuns.keys()) {
      if (!activeRunIds.has(id)) {
        alertedRuns.delete(id);
      }
    }

    // Broadcast alerts for newly-unresponsive tasks
    for (const alert of alerts) {
      broadcast({
        type: "hench:heartbeat-alert",
        ...alert,
        timestamp: new Date().toISOString(),
      });
    }
  }, HEARTBEAT_INTERVAL_MS);

  // Don't prevent process exit
  if (timer.unref) {
    timer.unref();
  }
}

/**
 * Start a periodic concurrency status broadcaster.
 *
 * Broadcasts `hench:concurrency-status` via WebSocket every 10 seconds
 * with current process count, max limit, utilization level, and queue info.
 * This enables real-time updates of the concurrency panel in the dashboard.
 *
 * Call this once at server startup alongside startHeartbeatMonitor.
 * The timer is unref'd so it won't prevent process exit.
 */
export function startConcurrencyMonitor(
  ctx: ServerContext,
  broadcast: WebSocketBroadcaster,
): void {
  const { activeExecutions } = stateForCtx(ctx);
  const CONCURRENCY_BROADCAST_MS = 10_000; // 10 seconds

  const timer = setInterval(() => {
    const henchDir = henchDirIn(ctx.projectDir);
    const locksDir = join(henchDir, "locks");
    const runsDir = join(henchDir, "runs");

    // Read max concurrent (respects runtime override from throttle controls)
    const maxConcurrent = getEffectiveMaxConcurrent(ctx.projectDir);

    // Read lock files
    let processCount = 0;
    try {
      const files = readdirSync(locksDir);
      for (const file of files) {
        if (!file.endsWith(".lock")) continue;
        try {
          const raw = readFileSync(join(locksDir, file), "utf-8");
          const lock = JSON.parse(raw) as ConcurrencyLockFile;
          if (isPidAlive(lock.pid)) processCount++;
        } catch {
          // skip corrupted lock files
        }
      }
    } catch {
      // locks dir doesn't exist yet
    }

    const dashboardRunning = countDashboardRunning(activeExecutions);
    const diskRunning = countDiskOnlyRunning(runsDir, activeExecutions);
    const totalRunning = dashboardRunning + diskRunning;
    const utilization = maxConcurrent > 0 ? processCount / maxConcurrent : 0;
    const level = concurrencyLevelOf(processCount, maxConcurrent);

    broadcast({
      type: "hench:concurrency-status",
      processCount,
      maxConcurrent,
      slotsAvailable: Math.max(0, maxConcurrent - processCount),
      level,
      utilization: Math.min(1, utilization),
      totalRunning,
      dashboardActive: activeExecutions.size,
      diskRunning,
      timestamp: new Date().toISOString(),
    });
  }, CONCURRENCY_BROADCAST_MS);

  if (timer.unref) {
    timer.unref();
  }
}

// ── Memory / resource monitoring ──────────────────────────────────────

/**
 * Attempt to read RSS (resident set size) for a given PID.
 *
 * Uses /proc/<pid>/statm on Linux and `ps` on macOS/other.
 * Returns null if the PID is unreachable or the read fails.
 */
function getProcessRss(pid: number): number | null {
  try {
    // Linux: read from /proc filesystem (no child process needed)
    try {
      const statm = readFileSync(`/proc/${pid}/statm`, "utf-8");
      const pages = parseInt(statm.split(" ")[1]!, 10);
      if (!isNaN(pages)) {
        // Page size is typically 4096 bytes
        return pages * 4096;
      }
    } catch {
      // Not Linux or PID gone — fall through to ps
    }

    // macOS / other: use ps command
    const out = execFileSync("ps", ["-o", "rss=", "-p", String(pid)], {
      windowsHide: true,
      timeout: 2000,
      encoding: "utf-8",
    });
    const kb = parseInt(out.trim(), 10);
    if (!isNaN(kb)) return kb * 1024;
    return null;
  } catch {
    return null;
  }
}

/** Which workspace's tracker each sampled dashboard process belongs to (taskId → runsDir). */
const processOwners = new Map<string, string>();

/** Collect full memory status snapshot. */
function collectMemoryStatus(): MemoryStatus {
  processOwners.clear();
  const { health, ...system } = readSystemMemory();

  const mem = process.memoryUsage();
  const load = loadavg() as [number, number, number];
  const cpuCount = cpus().length;

  // Collect per-process memory for active executions in every workspace —
  // memory is a property of the machine, not of one worktree.
  const processes: ProcessMemoryEntry[] = [];
  for (const [runsDir, wsState] of workspaceStates) {
    for (const [taskId, entry] of wsState.activeExecutions.entries()) {
      const pid = entry.handle.pid;
      if (pid == null) continue;
      const rssBytes = getProcessRss(pid);
      if (rssBytes != null) {
        processes.push({
          taskId,
          taskTitle: entry.state.taskTitle,
          pid,
          rssBytes,
          source: "dashboard",
        });
        processOwners.set(taskId, runsDir);
      }
    }
  }

  return {
    system,
    server: {
      pid: process.pid,
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      heapTotalBytes: mem.heapTotal,
      externalBytes: mem.external,
    },
    processes,
    health,
    loadAvg: load,
    cpuCount,
    timestamp: new Date().toISOString(),
  };
}

/** GET /api/hench/metrics — concurrent execution metrics and resource utilization. */
function handleMetrics(res: ServerResponse, runsDir: string): boolean {
  const summary = stateFor(runsDir).executionMetrics.getSummary();
  jsonResponse(res, 200, summary);
  return true;
}

/** GET /api/hench/metrics/snapshots — time-series execution metrics snapshots. */
function handleMetricsSnapshots(res: ServerResponse, runsDir: string): boolean {
  const { executionMetrics } = stateFor(runsDir);
  const snapshots = executionMetrics.getSnapshots();
  jsonResponse(res, 200, {
    snapshots,
    count: snapshots.length,
    maxSnapshots: executionMetrics.config.maxSnapshots,
    timestamp: new Date().toISOString(),
  });
  return true;
}

/** GET /api/hench/memory — system memory, per-process memory, and resource health. */
function handleMemory(res: ServerResponse): boolean {
  const status = collectMemoryStatus();
  jsonResponse(res, 200, status);
  return true;
}

/** GET /api/hench/memory/history — per-process memory history for all tracked processes. */
function handleMemoryHistory(res: ServerResponse, runsDir: string): boolean {
  const { processMemoryTracker } = stateFor(runsDir);
  const histories = processMemoryTracker.getAllHistories();
  jsonResponse(res, 200, {
    histories,
    activeProcesses: processMemoryTracker.activeCount,
    completedProcesses: processMemoryTracker.completedCount,
    timestamp: new Date().toISOString(),
  });
  return true;
}

/** GET /api/hench/memory/history/:taskId — memory history for a specific task. */
function handleMemoryHistoryByTask(taskId: string, res: ServerResponse, runsDir: string): boolean {
  const history = stateFor(runsDir).processMemoryTracker.getHistory(taskId);
  if (!history) {
    jsonResponse(res, 404, {
      error: "not_found",
      message: `No memory history for task ${taskId}`,
    });
    return true;
  }
  jsonResponse(res, 200, history);
  return true;
}

/** GET /api/hench/memory/leaks — leak detection summary for all active processes. */
function handleMemoryLeaks(res: ServerResponse, runsDir: string): boolean {
  const summary = stateFor(runsDir).processMemoryTracker.detectLeaks();
  jsonResponse(res, 200, summary);
  return true;
}

/**
 * Periodically broadcast memory + resource health via WebSocket.
 * Runs every 10 seconds so the memory panel stays live.
 *
 * Also records per-process RSS samples into the process memory tracker
 * for historical analysis and leak detection.
 */
export function startMemoryMonitor(broadcast: WebSocketBroadcaster, anchorRunsDir: string): void {
  const MEMORY_BROADCAST_MS = 10_000;

  warmSystemMemory();

  const timer = setInterval(() => {
    const status = collectMemoryStatus();

    // Record per-process samples into the tracker of the workspace that owns
    // the process, and one metrics snapshot per workspace over its own processes.
    const byWorkspace = new Map<string, ProcessMemoryEntry[]>();
    for (const proc of status.processes) {
      const owner = processOwners.get(proc.taskId);
      if (!owner) continue;
      stateFor(owner).processMemoryTracker.recordSample(proc.taskId, proc.taskTitle, proc.pid, proc.rssBytes);
      const list = byWorkspace.get(owner) ?? [];
      list.push(proc);
      byWorkspace.set(owner, list);
    }
    for (const [runsDir, wsState] of workspaceStates) {
      const own = byWorkspace.get(runsDir) ?? [];
      wsState.executionMetrics.recordSnapshot({
        concurrentCount: own.length,
        totalRssBytes: own.reduce((sum, p) => sum + p.rssBytes, 0),
        // Omitted rather than zeroed when the machine could not be read: a 0%
        // sample would drag the window's average down as if memory were free.
        systemMemoryPercent: status.system.usedPercent,
        loadAvg1m: status.loadAvg[0],
        perTaskRss: own.map((p) => ({ taskId: p.taskId, rssBytes: p.rssBytes })),
      });
      // Prune tracker entries for processes that are no longer active
      // (the workspace's activeExecutions map is the source of truth)
      for (const history of wsState.processMemoryTracker.getActiveHistories()) {
        if (!wsState.activeExecutions.has(history.taskId)) {
          wsState.processMemoryTracker.markCompleted(history.taskId);
        }
      }
    }

    // Leak alerts from every workspace; the metrics summary is the anchor's —
    // the broadcast is one frame for one dashboard (PR 12 tags frames per workspace).
    const leakAlerts = Array.from(workspaceStates.values()).flatMap((w) => w.processMemoryTracker.getLeakAlerts());
    const metricsSummary = stateFor(anchorRunsDir).executionMetrics.getSummary();

    broadcast({
      type: "hench:memory-status",
      ...status,
      ...(leakAlerts.length > 0 ? { leakAlerts } : {}),
      executionMetrics: metricsSummary,
    });
  }, MEMORY_BROADCAST_MS);

  if (timer.unref) {
    timer.unref();
  }
}

// ── Concurrency status ────────────────────────────────────────────────

/**
 * Lock file shape — matches hench/src/process/limiter.ts LockFileData.
 * Duplicated here to avoid runtime coupling with the hench package.
 */
interface ConcurrencyLockFile {
  pid: number;
  startedAt: string;
  taskId?: string;
}

/** Default max concurrent processes (matches hench DEFAULT_HENCH_CONFIG). */
const DEFAULT_MAX_CONCURRENT_PROCESSES = 3;

/** Concurrency utilization level for UI indicators. */
export type ConcurrencyLevel ="low" | "moderate" | "high" | "at_limit";

// ── Throttle state ────────────────────────────────────────────────────

/**
 * In-memory throttle state for manual execution controls.
 *
 * This is a runtime-only override — it does not persist to disk and resets
 * on server restart. The `concurrencyOverride` (when set) takes precedence
 * over the config-file value for all concurrency calculations. When
 * `paused` is true, new executions are rejected by the execute handler.
 */
interface ThrottleState {
  /** Whether new task executions are paused. */
  paused: boolean;
  /** Timestamp when pause was activated, or null if not paused. */
  pausedAt: string | null;
  /** Runtime concurrency limit override. null = use config value. */
  concurrencyOverride: number | null;
  /** Timestamp of last emergency stop, or null if never. */
  lastEmergencyStopAt: string | null;
  /** Count of executions terminated by last emergency stop. */
  lastEmergencyStopCount: number;
}

const throttleState: ThrottleState = {
  paused: false,
  pausedAt: null,
  concurrencyOverride: null,
  lastEmergencyStopAt: null,
  lastEmergencyStopCount: 0,
};

/**
 * Reset this module's process-wide mutable state (exposed for testing).
 *
 * Vitest runs multiple test *files* in one worker process, so these
 * module-level singletons persist across files: a leaked `activeExecutions`
 * entry or a `paused` throttle from one file changes another file's route
 * responses, and which files share a worker depends on machine load. Call
 * this in `beforeEach` so every route test starts from a known state.
 */
export function resetHenchRouteStateForTests(): void {
  workspaceStates.clear();
  processOwners.clear();
  aggregatorCache.clear();
  throttleState.paused = false;
  throttleState.pausedAt = null;
  throttleState.concurrencyOverride = null;
  throttleState.lastEmergencyStopAt = null;
  throttleState.lastEmergencyStopCount = 0;
}

/**
 * Get the effective max concurrent processes, respecting the runtime
 * override when set.
 */
export function getEffectiveMaxConcurrent(projectDir: string): number {
  if (throttleState.concurrencyOverride !== null) {
    return throttleState.concurrencyOverride;
  }
  return configuredMaxConcurrent(projectDir);
}

/** `guard.maxConcurrentProcesses` from the hench config, or the default when it is unset or not a number. */
function configuredMaxConcurrent(projectDir: string): number {
  const guard = loadHenchConfig(projectDir)?.guard as Record<string, unknown> | undefined;
  return typeof guard?.maxConcurrentProcesses === "number"
    ? guard.maxConcurrentProcesses
    : DEFAULT_MAX_CONCURRENT_PROCESSES;
}

/**
 * GET /api/hench/concurrency — returns concurrent execution status.
 *
 * Combines three data sources:
 * 1. PID lock files in .hench/locks/ (cross-process limiter)
 * 2. In-memory dashboard-triggered executions
 * 3. Disk-based running runs (.hench/runs/)
 *
 * Returns current/max counts, queue info, pending PRD tasks, and
 * a utilization level for visual indicators.
 */
function handleConcurrency(res: ServerResponse, ctx: ServerContext): boolean {
  jsonResponse(res, 200, collectConcurrencyStatus(ctx));
  return true;
}

/** What `GET /api/hench/concurrency` answers. */
export interface ConcurrencyStatus {
  processCount: number;
  maxConcurrent: number;
  slotsAvailable: number;
  level: ConcurrencyLevel;
  utilization: number;
  totalRunning: number;
  dashboardActive: number;
  diskRunning: number;
  pendingTasks: number;
  locks: Array<{ pid: number; startedAt: string; taskId?: string }>;
  timestamp: string;
}

/** Hench slots of one workspace: live lock holders against the effective limit. */
export interface ConcurrencySlots {
  processCount: number;
  maxConcurrent: number;
  slotsAvailable: number;
  level: ConcurrencyLevel;
  utilization: number;
  locks: ConcurrencyStatus["locks"];
}

/**
 * Slots in use, from the PID lock files hench's limiter holds in
 * `.hench/locks/` — the authoritative cross-process count — against the
 * limit (including a throttle override). Reads no run files, so the Live
 * overview can ask it on every request.
 */
export function readConcurrencySlots(ctx: ServerContext): ConcurrencySlots {
  // Read max concurrent (respects runtime override from throttle controls)
  const maxConcurrent = getEffectiveMaxConcurrent(ctx.projectDir);

  // Lock files whose PID is alive
  const locks: ConcurrencyStatus["locks"] = collectLiveLocks(locksDirOf(resolveLayout(ctx.projectDir).henchDir))
    .map((lock) => ({ pid: lock.pid, startedAt: lock.startedAt, taskId: lock.taskId }));

  // The "active process count" is the number of live lock-holding processes,
  // which is the authoritative cross-process count.
  const processCount = locks.length;
  const utilization = maxConcurrent > 0 ? processCount / maxConcurrent : 0;

  return {
    processCount,
    maxConcurrent,
    // Slots remaining before limit is reached
    slotsAvailable: Math.max(0, maxConcurrent - processCount),
    level: concurrencyLevelOf(processCount, maxConcurrent),
    utilization: Math.min(1, utilization),
    locks,
  };
}

/**
 * Runs on the machine against `guard.maxConcurrentProcesses`: live lock holders
 * in every worktree of the repository, as `GET /api/live` and the queue planner
 * count them, plus runs this server spawned that hold no lock yet (a run takes
 * its lock a moment after the spawn). An untagged lock cannot be matched to its
 * run, so the count errs toward full. Outside a repository, or when git fails,
 * only this worktree counts.
 */
export async function repositoryRunSlotUsage(
  ctx: ServerContext,
): Promise<{
  inUse: number;
  max: number;
  holders: Array<{ taskId: string | null; worktree: string }>;
  /** The holders in `ctx.projectDir` itself: a run there is in the checkout a new run would start in. */
  here: Array<{ taskId: string | null; worktree: string }>;
}> {
  const self = ctx.projectDir;
  const listed = (await listWorktrees(self).catch((): GitWorktree[] => [])).filter((wt) => !wt.bare).map((wt) => wt.path);
  const canonicalOf = (p: string): string => {
    try {
      return realpathSync.native(p);
    } catch {
      return p;
    }
  };
  const paths = new Map(listed.map((p) => [canonicalOf(p), p]));
  if (!paths.has(canonicalOf(self))) paths.set(canonicalOf(self), self);
  const holders: Array<{ taskId: string | null; worktree: string }> = [];
  for (const path of paths.values()) {
    for (const lock of collectLiveLocks(locksDirOf(resolveLayout(path).henchDir))) {
      holders.push({ taskId: lock.taskId ?? null, worktree: path });
    }
  }
  const locked = new Set(holders.map((h) => h.taskId).filter(Boolean));
  for (const taskId of stateForCtx(ctx).activeExecutions.keys()) {
    if (!locked.has(taskId)) holders.push({ taskId, worktree: self });
  }
  const selfKey = canonicalOf(self);
  const here = holders.filter((h) => canonicalOf(h.worktree) === selfKey);
  return { inUse: holders.length, max: getEffectiveMaxConcurrent(self), holders, here };
}

/** How full `inUse` of `max` slots is. */
export function concurrencyLevelOf(inUse: number, max: number): ConcurrencyLevel {
  const utilization = max > 0 ? inUse / max : 0;
  if (inUse >= max) return "at_limit";
  if (utilization >= 0.67) return "high";
  if (utilization > 0) return "moderate";
  return "low";
}

/** Dashboard-spawned executions that are starting or running. */
function countDashboardRunning(activeExecutions: ReadonlyMap<string, ActiveExecution>): number {
  return Array.from(activeExecutions.values()).filter(
    (e) => e.state.status === "running" || e.state.status === "starting",
  ).length;
}

/**
 * Run records on disk still marked running for a task this server is not
 * executing: runs started from a terminal. None when the runs directory does
 * not exist yet.
 */
function countDiskOnlyRunning(runsDir: string, activeExecutions: ReadonlyMap<string, ActiveExecution>): number {
  let count = 0;
  try {
    for (const file of readdirSync(runsDir)) {
      if (!file.endsWith(".json")) continue;
      const run = loadRunFile(runsDir, file.replace(/\.json$/, ""));
      if (run && run.status === "running" && !activeExecutions.has(run.taskId as string)) count++;
    }
  } catch {
    // runs dir may not exist
  }
  return count;
}

/** The concurrency status of one workspace, as `GET /api/hench/concurrency` answers it. */
export function collectConcurrencyStatus(ctx: ServerContext): ConcurrencyStatus {
  const { activeExecutions } = stateForCtx(ctx);
  const runsDir = join(henchDirIn(ctx.projectDir), "runs");
  const slots = readConcurrencySlots(ctx);

  // Count dashboard-triggered executions
  const dashboardActive = activeExecutions.size;
  const dashboardRunning = countDashboardRunning(activeExecutions);

  // 4. Count disk-based running runs (excludes dashboard-tracked ones)
  const diskRunningCount = countDiskOnlyRunning(runsDir, activeExecutions);

  // 5. Count pending PRD tasks
  let pendingTaskCount = 0;
  try {
    const prd = loadPRDSync(ctx.rexDir);
    if (prd && Array.isArray(prd.items)) {
      pendingTaskCount = countPendingTasks(prd.items as Array<Record<string, unknown>>);
    }
  } catch {
    // PRD not available
  }

  return {
    ...slots,
    // Total running tasks combines dashboard + disk sources (deduplicated)
    totalRunning: dashboardRunning + diskRunningCount,
    dashboardActive,
    diskRunning: diskRunningCount,
    pendingTasks: pendingTaskCount,
    timestamp: new Date().toISOString(),
  };
}

/** Recursively count pending/blocked tasks (leaf tasks only). */
function countPendingTasks(items: Array<Record<string, unknown>>): number {
  let count = 0;
  for (const item of items) {
    const children = item.children as Array<Record<string, unknown>> | undefined;
    if (children && children.length > 0) {
      count += countPendingTasks(children);
    } else {
      const status = item.status as string;
      if (status === "pending" || status === "blocked") {
        count++;
      }
    }
  }
  return count;
}

// ── Audit interface ───────────────────────────────────────────────────

/** Audit info for a single active task. */
interface AuditEntry {
  taskId: string;
  taskTitle: string;
  runId: string;
  pid: number | null;
  status: string;
  startedAt: string;
  lastActivityAt?: string;
  elapsedMs: number;
  stale: boolean;
  /** Source: "dashboard" (in-memory execution) or "disk" (run file with status=running). */
  source: "dashboard" | "disk";
  lastOutput?: string;
  turns?: number;
  model?: string;
  tokenUsage?: { input: number; output: number };
  /** Heartbeat health status: healthy, warning, unresponsive, or unknown. */
  heartbeatStatus: HeartbeatStatus;
  /** Number of missed heartbeat intervals since last activity. */
  missedHeartbeats: number;
}

/** GET /api/hench/audit — aggregate audit info for all active tasks. */
function handleAudit(res: ServerResponse, runsDir: string): boolean {
  const { activeExecutions } = stateFor(runsDir);
  const now = Date.now();
  const entries: AuditEntry[] = [];

  // 1. Dashboard-triggered executions (have PID from the managed child handle)
  for (const [taskId, entry] of activeExecutions.entries()) {
    const startMs = new Date(entry.state.startedAt).getTime();
    entries.push({
      taskId,
      taskTitle: entry.state.taskTitle,
      runId: entry.state.runId,
      pid: entry.handle.pid ?? null,
      status: entry.state.status,
      startedAt: entry.state.startedAt,
      elapsedMs: now - startMs,
      stale: false, // dashboard executions are tracked in real-time
      source: "dashboard",
      lastOutput: entry.state.lastOutput,
      heartbeatStatus: "healthy", // dashboard executions are tracked in real-time
      missedHeartbeats: 0,
    });
  }

  // 2. Disk-based running runs (from .hench/runs/*.json)
  const dashboardTaskIds = new Set(activeExecutions.keys());
  let files: string[];
  try {
    files = readdirSync(runsDir);
  } catch {
    files = [];
  }

  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    const id = file.replace(/\.json$/, "");
    const run = loadRunFile(runsDir, id);
    if (!run || run.status !== "running") continue;

    const runTaskId = run.taskId as string;
    // Skip if already tracked by a dashboard execution
    if (dashboardTaskIds.has(runTaskId)) continue;

    const lastActivity = run.lastActivityAt as string | undefined;
    const lastActivityMs = lastActivity ? new Date(lastActivity).getTime() : null;
    const stale = isRunStale(lastActivity, now);
    const startMs = new Date(run.startedAt as string).getTime();
    const hb = computeHeartbeatStatus(lastActivityMs, now);

    entries.push({
      taskId: runTaskId,
      taskTitle: run.taskTitle as string,
      runId: run.id as string,
      pid: null, // PIDs are not tracked in run files
      status: "running",
      startedAt: run.startedAt as string,
      lastActivityAt: lastActivity,
      elapsedMs: now - startMs,
      stale,
      source: "disk",
      turns: run.turns as number | undefined,
      model: run.model as string | undefined,
      tokenUsage: run.tokenUsage as { input: number; output: number } | undefined,
      heartbeatStatus: hb.status,
      missedHeartbeats: hb.missedHeartbeats,
    });
  }

  // System resource snapshot (process-level, not per-child)
  const mem = process.memoryUsage();
  const systemInfo = {
    serverPid: process.pid,
    serverUptime: Math.floor(process.uptime()),
    memoryUsage: {
      heapUsed: mem.heapUsed,
      heapTotal: mem.heapTotal,
      rss: mem.rss,
      external: mem.external,
    },
    activeExecutions: activeExecutions.size,
  };

  jsonResponse(res, 200, { entries, systemInfo, timestamp: new Date().toISOString() });
  return true;
}

/** How long a terminal-started run gets to exit on SIGTERM before SIGKILL. */
const RECORDED_PID_GRACE_MS = 5_000;
const RECORDED_PID_POLL_MS = 100;

function signalPid(pid: unknown, signal: NodeJS.Signals): boolean {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  if (process.platform === "win32" && pid % 4 !== 0) return false;
  try {
    process.kill(pid, signal);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stop the hench process of a run the dashboard did not start, by the pid on
 * its record. A pid is acted on only when the record says it is this host's
 * and the heartbeat — which re-writes the pid — is fresh: a stale record's pid
 * may since have been reused by an unrelated process. SIGTERM first, so hench
 * can stop its vendor child and write its record; SIGKILL to both if it has
 * not exited after {@link RECORDED_PID_GRACE_MS}. Returns whether a signal
 * was sent.
 */
async function stopRecordedRunProcess(run: Record<string, unknown>): Promise<boolean> {
  const pid = run.pid;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  if (typeof run.host === "string" && run.host !== hostname()) return false;
  if (isRunStale(run.lastActivityAt, Date.now()) || !isPidAlive(pid)) return false;
  if (!signalPid(pid, "SIGTERM")) return false;
  const deadline = Date.now() + RECORDED_PID_GRACE_MS;
  while (Date.now() < deadline && isPidAlive(pid)) {
    await new Promise((resolve) => setTimeout(resolve, RECORDED_PID_POLL_MS));
  }
  if (isPidAlive(pid)) {
    signalPid(pid, "SIGKILL");
    signalPid(run.vendorPid, "SIGKILL");
  }
  return true;
}

/** POST /api/hench/execute/:taskId/terminate — terminate a running task. */
async function handleTerminate(
  taskId: string,
  res: ServerResponse,
  runsDir: string,
  broadcast?: WebSocketBroadcaster,
  onStatusInvalidate?: () => void,
): Promise<boolean> {
  const { status, body } = await terminateIn(runsDir, taskId, broadcast);
  if (status === 200) onStatusInvalidate?.();
  jsonResponse(res, status, body);
  return true;
}

/** Stop a task's run exactly as `POST /api/hench/execute/:taskId/terminate` would, for a caller inside this server. */
export function terminateTaskExecution(ctx: ServerContext, taskId: string, broadcast?: WebSocketBroadcaster): Promise<Terminated> {
  return terminateIn(runsDirOf(ctx), taskId, broadcast);
}

interface Terminated {
  status: number;
  body: Record<string, unknown>;
}

async function terminateIn(runsDir: string, taskId: string, broadcast?: WebSocketBroadcaster): Promise<Terminated> {
  const notFound: Terminated = { status: 404, body: { error: `No active execution found for task "${taskId}"` } };
  const { activeExecutions, executionMetrics, processMemoryTracker, heldExecutions } = stateFor(runsDir);
  const entry = activeExecutions.get(taskId);

  // A run paused for an update has no process: Stop forgets it, and the hub
  // forgets its queued resume when the server answers it 410.
  const held = entry ? undefined : heldExecutions.get(taskId);
  if (held) {
    heldExecutions.delete(taskId);
    const stopped: TaskExecutionStatus = {
      ...held.state,
      status: "failed",
      finishedAt: new Date().toISOString(),
      error: "Stopped while paused for an update",
    };
    broadcastExecState(broadcast, stopped);
    return { status: 200, body: { taskId, runId: held.state.runId, terminated: true, method: "held-removed", message: "Paused run removed" } };
  }

  if (!entry) {
    // Check if there's a disk-based running run we can at least mark as failed
    let files: string[];
    try {
      files = readdirSync(runsDir);
    } catch {
      return notFound;
    }

    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      const id = file.replace(/\.json$/, "");
      const found = loadRunFile(runsDir, id);
      if (found && found.status === "running" && found.taskId === taskId) {
        // Started from a terminal: stop the hench process by its recorded pid
        // when that pid is trustworthy, then mark the record — re-read, since
        // hench may have written its own final status while exiting.
        const signalled = await stopRecordedRunProcess(found);
        const run = loadRunFile(runsDir, id) ?? found;
        if (run.status === "running") {
          run.status = "failed";
          run.error = "Terminated via audit interface";
          run.finishedAt = new Date().toISOString();
          const runPath = join(runsDir, `${id}.json`);
          try {
            writeFileSync(runPath, JSON.stringify(run, null, 2) + "\n", "utf-8");
          } catch (err) {
            return { status: 500, body: { error: `Failed to update run: ${errorMessage(err)}` } };
          }
        }
        return {
          status: 200,
          body: {
            taskId,
            runId: id,
            terminated: true,
            ...(signalled
              ? { pid: found.pid, signalSent: true, method: "pid-signal", message: "Process terminated by its recorded pid" }
              : { method: "disk-mark", message: "Run marked as terminated (process not managed by dashboard)" }),
          },
        };
      }
    }

    return notFound;
  }

  // Kill the managed process and wait for it to actually exit (escalating to
  // SIGKILL if it doesn't respond to SIGTERM within the grace period) before
  // touching any state below. Deleting the activeExecutions entry before the
  // process is confirmed dead would let a second run start on the same task
  // while this one might still be alive — including still-running hench/LLM
  // CLI children that could keep mutating the PRD tree.
  const pid = entry.handle.pid;
  const killed = pid !== undefined;
  // Escalates to SIGKILL internally if the process doesn't exit within the
  // default grace period, so by the time this resolves it is confirmed gone.
  await killWithFallback(entry.handle);

  // Update state
  entry.state.status = "failed";
  entry.state.finishedAt = new Date().toISOString();
  entry.state.error = "Terminated via audit interface";

  broadcastExecState(broadcast, { ...entry.state });
  processMemoryTracker.markCompleted(taskId);
  executionMetrics.taskCompleted(taskId);
  activeExecutions.delete(taskId);

  return {
    status: 200,
    body: {
      taskId,
      runId: entry.state.runId,
      pid,
      terminated: true,
      signalSent: killed,
      method: "sigterm-or-sigkill",
      message: "Process terminated",
    },
  };
}

// ── Graceful shutdown ─────────────────────────────────────────────────────

/**
 * Result returned by {@link shutdownActiveExecutions}.
 *
 * Callers (e.g. `gracefulShutdown` in start.ts) use these counts to
 * build a final verification summary and to decide whether to exit clean.
 */
export interface ShutdownExecutionsResult {
  /** Number of executions that were cleanly terminated. */
  terminated: number;
  /** Number of executions that failed to terminate (kill errored or timed out). */
  failed: number;
}

/**
 * Gracefully terminate all active hench executions on server shutdown.
 *
 * Iterates over all entries in `activeExecutions`, sends SIGTERM to each
 * managed child, and waits up to `gracePeriodMs` for them to exit.  Any
 * process that does not exit within the grace period receives SIGKILL.
 *
 * This must be called before the HTTP server closes so that child processes
 * are not orphaned.  The function resolves only after all processes have
 * been signalled and (best-effort) waited for.
 *
 * @param gracePeriodMs  How long to wait for each process to exit gracefully
 *                       before force-killing it.  Defaults to 5 000 ms.
 *                       Can be overridden via the `HENCH_SHUTDOWN_TIMEOUT_MS`
 *                       environment variable.
 * @returns Counts of terminated and failed executions for verification.
 */
export async function shutdownActiveExecutions(
  gracePeriodMs: number = Number(process.env["HENCH_SHUTDOWN_TIMEOUT_MS"] ?? 5_000),
): Promise<ShutdownExecutionsResult> {
  const all: Array<[string, ActiveExecution, HenchWorkspaceState]> = [];
  for (const wsState of workspaceStates.values()) {
    for (const [taskId, entry] of wsState.activeExecutions) all.push([taskId, entry, wsState]);
  }
  if (all.length === 0) return { terminated: 0, failed: 0 };

  const count = all.length;
  console.log(`[shutdown] terminating ${count} active execution(s)`);

  let terminated = 0;
  let failed = 0;

  const terminations = all.map(
    async ([taskId, entry, wsState]) => {
      const pid = entry.handle.pid;
      const pidInfo = pid != null ? ` (pid ${pid})` : "";
      try {
        // The whole tree: on Windows a plain kill is TerminateProcess on `ndx work`
        // alone, and a vendor CLI behind a shell would keep running.
        await terminateManagedTree(entry.handle, gracePeriodMs);
        console.log(`[shutdown] execution ${taskId}${pidInfo} terminated`);
        terminated++;
      } catch (err) {
        const error = err as Error;
        console.error(`[shutdown] execution ${taskId}${pidInfo} failed to terminate: ${error.message}`);
        failed++;
      } finally {
        wsState.processMemoryTracker.markCompleted(taskId);
        wsState.executionMetrics.taskCompleted(taskId);
        wsState.activeExecutions.delete(taskId);
      }
    },
  );

  await Promise.all(terminations);

  if (failed === 0) {
    console.log(`[shutdown] all ${count} execution(s) terminated`);
  } else {
    console.error(`[shutdown] ${terminated}/${count} execution(s) terminated — ${failed} failed to exit`);
  }

  return { terminated, failed };
}

// ── Throttle controls ─────────────────────────────────────────────────

/**
 * GET /api/hench/throttle — return current throttle state.
 *
 * Includes the effective concurrency limit, pause state, and info
 * about the config-file default for UI comparison.
 */
function handleThrottleGet(res: ServerResponse, ctx: ServerContext): boolean {
  const { activeExecutions } = stateForCtx(ctx);
  const configMax = configuredMaxConcurrent(ctx.projectDir);

  const effective = throttleState.concurrencyOverride ?? configMax;

  jsonResponse(res, 200, {
    paused: throttleState.paused,
    pausedAt: throttleState.pausedAt,
    concurrencyOverride: throttleState.concurrencyOverride,
    effectiveMaxConcurrent: effective,
    configMaxConcurrent: configMax,
    lastEmergencyStopAt: throttleState.lastEmergencyStopAt,
    lastEmergencyStopCount: throttleState.lastEmergencyStopCount,
    activeExecutions: activeExecutions.size,
    timestamp: new Date().toISOString(),
  });
  return true;
}

/**
 * PUT /api/hench/throttle — adjust the runtime concurrency override.
 *
 * Body: { maxConcurrent: number | null }
 * Pass null to clear the override and revert to the config-file value.
 */
async function handleThrottleUpdate(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ServerContext,
  broadcast?: WebSocketBroadcaster,
): Promise<boolean> {
  const body = await readJsonBody(req, res);
  if (body === undefined) return true;

  const value = body.maxConcurrent;
  if (value === null || value === undefined) {
    // Clear override — revert to config value
    throttleState.concurrencyOverride = null;
  } else if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 20) {
    throttleState.concurrencyOverride = value;
  } else {
    errorResponse(res, 400, "maxConcurrent must be an integer between 1 and 20, or null to clear");
    return true;
  }

  // Broadcast updated concurrency status so the concurrency panel refreshes
  if (broadcast) {
    broadcastThrottleState(broadcast, ctx);
  }

  const effective = getEffectiveMaxConcurrent(ctx.projectDir);
  jsonResponse(res, 200, {
    ok: true,
    concurrencyOverride: throttleState.concurrencyOverride,
    effectiveMaxConcurrent: effective,
  });
  return true;
}

/**
 * POST /api/hench/throttle/pause — pause new task executions.
 *
 * Running executions continue but no new ones can be started.
 */
function handleThrottlePause(
  res: ServerResponse,
  broadcast?: WebSocketBroadcaster,
  ctx?: ServerContext,
): boolean {
  if (throttleState.paused) {
    errorResponse(res, 409, "Executions are already paused");
    return true;
  }

  throttleState.paused = true;
  throttleState.pausedAt = new Date().toISOString();

  if (broadcast && ctx) broadcastThrottleState(broadcast, ctx);

  jsonResponse(res, 200, {
    ok: true,
    paused: true,
    pausedAt: throttleState.pausedAt,
  });
  return true;
}

/**
 * POST /api/hench/throttle/resume — resume new task executions.
 */
function handleThrottleResume(
  res: ServerResponse,
  broadcast?: WebSocketBroadcaster,
  ctx?: ServerContext,
): boolean {
  if (!throttleState.paused) {
    errorResponse(res, 409, "Executions are not paused");
    return true;
  }

  throttleState.paused = false;
  throttleState.pausedAt = null;

  if (broadcast && ctx) broadcastThrottleState(broadcast, ctx);

  jsonResponse(res, 200, {
    ok: true,
    paused: false,
  });
  return true;
}

/**
 * POST /api/hench/throttle/emergency-stop — terminate all running executions.
 *
 * Sends SIGTERM to every active dashboard-managed execution and pauses new
 * ones. Body must include `{ confirm: true }` to prevent accidental use.
 */
async function handleEmergencyStop(
  req: IncomingMessage,
  res: ServerResponse,
  broadcast?: WebSocketBroadcaster,
  ctx?: ServerContext,
  onStatusInvalidate?: () => void,
): Promise<boolean> {
  const body = await readJsonBody(req, res);
  if (body === undefined) return true;

  if (body.confirm !== true) {
    errorResponse(res, 400, "Emergency stop requires { confirm: true } in request body");
    return true;
  }

  const targets = ctx ? [stateForCtx(ctx)] : Array.from(workspaceStates.values());
  const all: Array<[string, ActiveExecution, HenchWorkspaceState]> = [];
  for (const wsState of targets) {
    for (const [taskId, entry] of wsState.activeExecutions) all.push([taskId, entry, wsState]);
  }
  const count = all.length;

  if (count === 0) {
    jsonResponse(res, 200, {
      ok: true,
      terminated: 0,
      failed: 0,
      message: "No active executions to stop",
    });
    return true;
  }

  // Pause new executions automatically
  throttleState.paused = true;
  throttleState.pausedAt = new Date().toISOString();

  // Terminate all active executions
  console.log(`[emergency-stop] terminating ${count} active execution(s)`);

  let terminated = 0;
  let failed = 0;

  const terminations = all.map(
    async ([taskId, entry, wsState]) => {
      const pid = entry.handle.pid;
      const pidInfo = pid != null ? ` (pid ${pid})` : "";
      try {
        await killWithFallback(entry.handle, 3000);
        console.log(`[emergency-stop] execution ${taskId}${pidInfo} terminated`);
        terminated++;
      } catch (err) {
        const error = err as Error;
        console.error(`[emergency-stop] execution ${taskId}${pidInfo} failed: ${error.message}`);
        failed++;
      } finally {
        // Update state before removing
        entry.state.status = "failed";
        entry.state.finishedAt = new Date().toISOString();
        entry.state.error = "Terminated via emergency stop";
        broadcastExecState(broadcast, { ...entry.state });
        wsState.processMemoryTracker.markCompleted(taskId);
        wsState.executionMetrics.taskCompleted(taskId);
        wsState.activeExecutions.delete(taskId);
      }
    },
  );

  await Promise.all(terminations);

  throttleState.lastEmergencyStopAt = new Date().toISOString();
  throttleState.lastEmergencyStopCount = terminated + failed;

  if (broadcast && ctx) broadcastThrottleState(broadcast, ctx);
  onStatusInvalidate?.();

  jsonResponse(res, 200, {
    ok: true,
    terminated,
    failed,
    paused: true,
    message: `Emergency stop complete: ${terminated} terminated, ${failed} failed. New executions paused.`,
  });
  return true;
}

/**
 * Broadcast updated throttle state over WebSocket for real-time UI updates.
 */
function broadcastThrottleState(
  broadcast: WebSocketBroadcaster,
  ctx: ServerContext,
): void {
  const { activeExecutions } = stateForCtx(ctx);
  const configMax = configuredMaxConcurrent(ctx.projectDir);

  broadcast({
    type: "hench:throttle-state",
    paused: throttleState.paused,
    pausedAt: throttleState.pausedAt,
    concurrencyOverride: throttleState.concurrencyOverride,
    effectiveMaxConcurrent: throttleState.concurrencyOverride ?? configMax,
    configMaxConcurrent: configMax,
    lastEmergencyStopAt: throttleState.lastEmergencyStopAt,
    lastEmergencyStopCount: throttleState.lastEmergencyStopCount,
    activeExecutions: activeExecutions.size,
    timestamp: new Date().toISOString(),
  });
}

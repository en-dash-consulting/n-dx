/**
 * The global monitor's model: every repository's runs and the hub's queue,
 * reduced to one machine-wide picture. Pure, so main, renderer and tests share it.
 *
 * Sources (untrusted JSON, read field by field):
 * - `GET /api/hub/queue` — `PublicQueueSnapshot` (packages/web/src/hub/admission.ts):
 *   machine-wide `entries` (FIFO), `dropped`, `running`, `limits.maxSessions`,
 *   `memoryPaused`.
 * - `GET /p/<id>/api/live` — `LiveSnapshot` (packages/web/src/server/routes-live.ts):
 *   `runs` (running, across every worktree of the repository) and `recent`
 *   (finished in the last hour), plus `queue.queued` for queued task titles.
 *   One anchor-addressed read covers every worktree, so worktrees are never
 *   fetched separately and a run is never seen twice.
 *
 * Runs are keyed by project id + run id. Queued requests come from the hub
 * queue only (each project's `queue.queued` is the same list, narrowed), and
 * are never counted as live processes.
 */

import type { WorkspacesByProject, HubProject } from "./sidebar-model.js";

// ── Parsed source shapes ──────────────────────────────────────────────────

export interface LiveRunRecord {
  runId: string;
  taskId: string | null;
  /** Short title when the PRD has one, else the title. */
  title: string | null;
  status: string;
  branch: string | null;
  worktreeKey: string | null;
  worktreeName: string | null;
  isAnchor: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  startedFrom: "dashboard" | "terminal" | null;
  heartbeatAgeMs: number | null;
  stale: boolean;
  liveness: string | null;
}

export interface LiveAnswer {
  runs: LiveRunRecord[];
  recent: LiveRunRecord[];
  /** Queued task titles the project's PRD knows, by `<workspace key or "">\u0000<taskId>`. */
  queuedTitles: Map<string, string>;
}

export interface QueueEntryRecord {
  projectId: string;
  workspace: string | null;
  taskId: string;
  enqueuedAt: string;
}

export interface DroppedEntryRecord extends QueueEntryRecord {
  droppedAt: string;
  status: number | null;
  error: string;
}

export interface QueueAnswer {
  entries: QueueEntryRecord[];
  dropped: DroppedEntryRecord[];
  running: number;
  maxSessions: number | null;
  memoryPaused: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseRun(value: unknown): LiveRunRecord | null {
  if (!isRecord(value)) return null;
  const runId = str(value.runId);
  const status = str(value.status);
  if (!runId || !status) return null;
  const worktree = isRecord(value.worktree) ? value.worktree : {};
  const startedFrom = value.startedFrom === "dashboard" || value.startedFrom === "terminal" ? value.startedFrom : null;
  return {
    runId,
    taskId: str(value.taskId),
    title: str(value.taskShortTitle) ?? str(value.taskTitle),
    status,
    branch: str(value.branch) ?? str(worktree.branch),
    worktreeKey: str(worktree.key),
    worktreeName: str(worktree.name),
    isAnchor: worktree.isAnchor === true,
    startedAt: str(value.startedAt),
    finishedAt: str(value.finishedAt),
    startedFrom,
    heartbeatAgeMs: num(value.heartbeatAgeMs),
    stale: value.stale === true,
    liveness: str(value.liveness),
  };
}

function parseRuns(value: unknown): LiveRunRecord[] {
  if (!Array.isArray(value)) return [];
  return value.map(parseRun).filter((r): r is LiveRunRecord => r !== null);
}

export function queuedTitleKey(workspace: string | null, taskId: string): string {
  return `${workspace ?? ""}\u0000${taskId}`;
}

/** `GET /p/<id>/api/live`, or null when the answer is not a live snapshot. */
export function parseLiveAnswer(body: unknown): LiveAnswer | null {
  if (!isRecord(body) || !Array.isArray(body.runs)) return null;
  const queuedTitles = new Map<string, string>();
  const queue = isRecord(body.queue) ? body.queue : {};
  if (Array.isArray(queue.queued)) {
    for (const entry of queue.queued) {
      if (!isRecord(entry)) continue;
      const taskId = str(entry.taskId);
      const title = str(entry.taskShortTitle) ?? str(entry.taskTitle);
      if (taskId && title) queuedTitles.set(queuedTitleKey(str(entry.workspace), taskId), title);
    }
  }
  return { runs: parseRuns(body.runs), recent: parseRuns(body.recent), queuedTitles };
}

function parseEntry(value: unknown): QueueEntryRecord | null {
  if (!isRecord(value)) return null;
  const projectId = str(value.projectId);
  const taskId = str(value.taskId);
  const enqueuedAt = str(value.enqueuedAt);
  if (!projectId || !taskId || !enqueuedAt) return null;
  return { projectId, workspace: str(value.workspace), taskId, enqueuedAt };
}

/** `GET /api/hub/queue`, or null when the answer is not a queue snapshot. */
export function parseQueueAnswer(body: unknown): QueueAnswer | null {
  if (!isRecord(body) || !Array.isArray(body.entries)) return null;
  const entries = body.entries.map(parseEntry).filter((e): e is QueueEntryRecord => e !== null);
  const dropped: DroppedEntryRecord[] = [];
  if (Array.isArray(body.dropped)) {
    for (const raw of body.dropped) {
      const entry = parseEntry(raw);
      if (!entry || !isRecord(raw)) continue;
      dropped.push({
        ...entry,
        droppedAt: str(raw.droppedAt) ?? entry.enqueuedAt,
        status: num(raw.status),
        error: str(raw.error) ?? "The project server would not start it.",
      });
    }
  }
  const limits = isRecord(body.limits) ? body.limits : {};
  return {
    entries,
    dropped,
    running: num(body.running) ?? 0,
    maxSessions: num(limits.maxSessions),
    memoryPaused: body.memoryPaused === true,
  };
}

// ── Classification ────────────────────────────────────────────────────────

/** Statuses hench writes for a run that ended badly (packages/hench/src/schema/v1.ts `RunStatus`). */
export const FAILURE_STATUSES: ReadonlySet<string> = new Set(["failed", "timeout", "budget_exceeded", "error_transient"]);

/** How long a failed run stays on Attention. `/api/live` `recent` reaches back as far. */
export const FAILED_WINDOW_MS = 60 * 60 * 1000;

export type RunClass = "running" | "no-heartbeat" | "failed";

/**
 * Where a run belongs, or null when it needs no monitor row (completed,
 * cancelled, or failed longer ago than {@link FAILED_WINDOW_MS}).
 *
 * A running run with a stale heartbeat, or whose process is gone (`orphaned`),
 * is "No heartbeat" — never "failed": it may still finish.
 */
export function classifyRun(run: LiveRunRecord, now: number): RunClass | null {
  if (run.status === "running") return run.stale || run.liveness === "orphaned" ? "no-heartbeat" : "running";
  if (!FAILURE_STATUSES.has(run.status)) return null;
  const finished = run.finishedAt ? Date.parse(run.finishedAt) : Number.NaN;
  return Number.isFinite(finished) && now - finished <= FAILED_WINDOW_MS ? "failed" : null;
}

// ── The model ─────────────────────────────────────────────────────────────

export type StartSource = "dashboard" | "terminal" | "unknown";

export interface MonitorRun {
  /** `<projectId>\u0000<runId>`. */
  key: string;
  projectId: string;
  repoName: string;
  runId: string;
  taskId: string | null;
  title: string;
  /** Null for the repository's main checkout. */
  worktreeKey: string | null;
  worktreeLabel: string;
  branch: string | null;
  status: string;
  class: RunClass;
  startedFrom: StartSource;
  startedAt: string | null;
  finishedAt: string | null;
  /** Milliseconds since the last heartbeat, while running. */
  quietMs: number | null;
}

export type QueueReason = "at-capacity" | "low-memory" | "waiting";

export const QUEUE_REASON_LABEL: Record<QueueReason, string> = {
  "at-capacity": "All dashboard slots in use",
  "low-memory": "Admission paused: low memory",
  waiting: "Waiting for admission",
};

export interface MonitorQueued {
  key: string;
  projectId: string;
  repoName: string;
  taskId: string;
  title: string;
  worktreeKey: string | null;
  worktreeLabel: string;
  enqueuedAt: string;
  waitMs: number;
  /** 1-based, machine-wide FIFO order. */
  position: number;
  reason: QueueReason;
}

export interface MonitorDropped {
  key: string;
  projectId: string;
  repoName: string;
  taskId: string;
  title: string;
  worktreeKey: string | null;
  worktreeLabel: string;
  droppedAt: string;
  error: string;
}

export type MonitorRepoStatus = "online" | "starting" | "unavailable";

export interface MonitorRepo {
  id: string;
  name: string;
  status: MonitorRepoStatus;
  /** Why it is unavailable, in words. */
  error: string | null;
  worktrees: number;
  /** The main checkout's branch, when known. */
  branch: string | null;
  running: number;
  attention: number;
  queued: number;
}

export interface MonitorModel {
  /** False until the first poll has answered. */
  loaded: boolean;
  generatedAt: string | null;
  repos: MonitorRepo[];
  /** Running, no-heartbeat and failed runs. */
  runs: MonitorRun[];
  queued: MonitorQueued[];
  dropped: MonitorDropped[];
  hub: {
    /** Null while the hub queue answered; else why it did not. */
    queueError: string | null;
    /** Dashboard sessions the admission gate holds, and its cap. */
    slots: { inUse: number; max: number } | null;
    memoryPaused: boolean;
  };
  counts: {
    /** Running plus no-heartbeat. */
    active: number;
    noHeartbeat: number;
    failed: number;
    /** Failed + no heartbeat + dropped. */
    attention: number;
    queued: number;
    /** Active runs started from a terminal (the gate does not count them). */
    terminalRuns: number;
  };
}

export const EMPTY_MONITOR: MonitorModel = {
  loaded: false,
  generatedAt: null,
  repos: [],
  runs: [],
  queued: [],
  dropped: [],
  hub: { queueError: null, slots: null, memoryPaused: false },
  counts: { active: 0, noHeartbeat: 0, failed: 0, attention: 0, queued: 0, terminalRuns: 0 },
};

/** One project's live read: the answer, or why there is none. */
export type LiveResult = { ok: true; live: LiveAnswer } | { ok: false; error: string };
export type QueueResult = { ok: true; queue: QueueAnswer } | { ok: false; error: string };

export interface MonitorInput {
  now: number;
  projects: readonly HubProject[];
  workspaces: WorkspacesByProject;
  /** Per project id; a project with no entry was not read this round. */
  live: ReadonlyMap<string, LiveResult>;
  queue: QueueResult;
}

function lastSegment(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

const HUB_STATE_ERROR: Record<string, string> = {
  stopped: "Its server is stopped.",
  unreachable: "The hub cannot reach its server.",
};

function worktreeLabelFor(workspaces: WorkspacesByProject, projectId: string, key: string | null): string {
  const known = workspaces.get(projectId) ?? null;
  const match = known?.find((w) => (key === null ? w.isAnchor : w.key === key));
  if (match) return match.branch ?? lastSegment(match.path);
  return key ?? "main checkout";
}

function untitled(taskId: string | null): string {
  return taskId ? `Task ${taskId.slice(0, 8)}` : "Run without a task";
}

function byTime(a: string | null, b: string | null): number {
  return (a ? Date.parse(a) : 0) - (b ? Date.parse(b) : 0);
}

const CLASS_ORDER: Record<RunClass, number> = { failed: 0, "no-heartbeat": 1, running: 2 };

export function buildMonitor(input: MonitorInput): MonitorModel {
  const { now, projects, workspaces, live, queue } = input;
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const repoName = (id: string) => names.get(id) ?? id;

  const runs = new Map<string, MonitorRun>();
  for (const project of projects) {
    const result = live.get(project.id);
    if (!result?.ok) continue;
    // `recent` after `runs`: a run in both has finished, and its final record wins.
    for (const record of [...result.live.runs, ...result.live.recent]) {
      const key = `${project.id}\u0000${record.runId}`;
      const cls = classifyRun(record, now);
      if (!cls) {
        runs.delete(key);
        continue;
      }
      const worktreeKey = record.isAnchor ? null : record.worktreeKey;
      runs.set(key, {
        key,
        projectId: project.id,
        repoName: project.name,
        runId: record.runId,
        taskId: record.taskId,
        title: record.title ?? untitled(record.taskId),
        worktreeKey,
        worktreeLabel: record.branch ?? record.worktreeName ?? worktreeLabelFor(workspaces, project.id, worktreeKey),
        branch: record.branch,
        status: record.status,
        class: cls,
        startedFrom: record.startedFrom ?? "unknown",
        startedAt: record.startedAt,
        finishedAt: record.finishedAt,
        quietMs: record.status === "running" ? record.heartbeatAgeMs : null,
      });
    }
  }
  const runList = [...runs.values()].sort(
    (a, b) => CLASS_ORDER[a.class] - CLASS_ORDER[b.class] || a.repoName.localeCompare(b.repoName) || byTime(a.startedAt, b.startedAt),
  );

  const titleOf = (projectId: string, workspace: string | null, taskId: string) => {
    const result = live.get(projectId);
    return (result?.ok ? result.live.queuedTitles.get(queuedTitleKey(workspace, taskId)) : undefined) ?? untitled(taskId);
  };

  const q = queue.ok ? queue.queue : null;
  const reason: QueueReason = !q
    ? "waiting"
    : q.memoryPaused
      ? "low-memory"
      : q.maxSessions !== null && q.running >= q.maxSessions
        ? "at-capacity"
        : "waiting";
  const queued: MonitorQueued[] = (q?.entries ?? []).map((entry, index) => ({
    key: `${entry.projectId}\u0000${entry.workspace ?? ""}\u0000${entry.taskId}\u0000${entry.enqueuedAt}`,
    projectId: entry.projectId,
    repoName: repoName(entry.projectId),
    taskId: entry.taskId,
    title: titleOf(entry.projectId, entry.workspace, entry.taskId),
    worktreeKey: entry.workspace,
    worktreeLabel: worktreeLabelFor(workspaces, entry.projectId, entry.workspace),
    enqueuedAt: entry.enqueuedAt,
    waitMs: Math.max(0, now - (Date.parse(entry.enqueuedAt) || now)),
    position: index + 1,
    reason,
  }));
  const dropped: MonitorDropped[] = (q?.dropped ?? []).map((entry) => ({
    key: `${entry.projectId}\u0000${entry.workspace ?? ""}\u0000${entry.taskId}\u0000${entry.droppedAt}`,
    projectId: entry.projectId,
    repoName: repoName(entry.projectId),
    taskId: entry.taskId,
    title: titleOf(entry.projectId, entry.workspace, entry.taskId),
    worktreeKey: entry.workspace,
    worktreeLabel: worktreeLabelFor(workspaces, entry.projectId, entry.workspace),
    droppedAt: entry.droppedAt,
    error: entry.error,
  }));

  const repos: MonitorRepo[] = [...projects]
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map((project) => {
      const result = live.get(project.id);
      const status: MonitorRepoStatus =
        project.state === "starting" ? "starting" : project.state === "healthy" && result?.ok ? "online" : "unavailable";
      const error =
        status !== "unavailable"
          ? null
          : project.state !== "healthy"
            ? (HUB_STATE_ERROR[project.state] ?? `Its server is ${project.state}.`)
            : result && !result.ok
              ? result.error
              : "Not read yet.";
      const known = workspaces.get(project.id) ?? null;
      const mine = runList.filter((r) => r.projectId === project.id);
      return {
        id: project.id,
        name: project.name,
        status,
        error,
        worktrees: known?.length ?? project.worktrees.length,
        branch: known?.find((w) => w.isAnchor)?.branch ?? null,
        running: mine.filter((r) => r.class !== "failed").length,
        attention: mine.filter((r) => r.class !== "running").length + dropped.filter((d) => d.projectId === project.id).length,
        queued: queued.filter((e) => e.projectId === project.id).length,
      };
    });

  const active = runList.filter((r) => r.class !== "failed");
  const noHeartbeat = runList.filter((r) => r.class === "no-heartbeat").length;
  const failed = runList.filter((r) => r.class === "failed").length;
  return {
    loaded: true,
    generatedAt: new Date(now).toISOString(),
    repos,
    runs: runList,
    queued,
    dropped,
    hub: {
      queueError: queue.ok ? null : queue.error,
      slots: q && q.maxSessions !== null ? { inUse: q.running, max: q.maxSessions } : null,
      memoryPaused: q?.memoryPaused ?? false,
    },
    counts: {
      active: active.length,
      noHeartbeat,
      failed,
      attention: noHeartbeat + failed + dropped.length,
      queued: queued.length,
      terminalRuns: active.filter((r) => r.startedFrom === "terminal").length,
    },
  };
}

// ── Grouping for All runs ────────────────────────────────────────────────

export type Grouping = "status" | "repo";
export const GROUPINGS: readonly Grouping[] = ["status", "repo"];

export type MonitorRow =
  | { kind: "run"; run: MonitorRun }
  | { kind: "queued"; entry: MonitorQueued }
  | { kind: "dropped"; entry: MonitorDropped };

export interface MonitorGroup {
  id: string;
  title: string;
  /** Shown beside the title, e.g. a repository's unavailability. */
  note: string | null;
  rows: MonitorRow[];
}

/** Attention rows: failed, then no heartbeat, then dropped queue entries. */
export function attentionRows(model: MonitorModel): MonitorRow[] {
  return [
    ...model.runs.filter((r) => r.class === "failed").map((run) => ({ kind: "run" as const, run })),
    ...model.runs.filter((r) => r.class === "no-heartbeat").map((run) => ({ kind: "run" as const, run })),
    ...model.dropped.map((entry) => ({ kind: "dropped" as const, entry })),
  ];
}

export function groupRows(model: MonitorModel, grouping: Grouping): MonitorGroup[] {
  if (grouping === "status") {
    return [
      { id: "attention", title: "Needs attention", note: null, rows: attentionRows(model) },
      {
        id: "running",
        title: "Running",
        note: null,
        rows: model.runs.filter((r) => r.class === "running").map((run) => ({ kind: "run" as const, run })),
      },
      { id: "queue", title: "Queue", note: null, rows: model.queued.map((entry) => ({ kind: "queued" as const, entry })) },
    ];
  }
  const attention = attentionRows(model);
  return model.repos.map((repo) => ({
    id: `repo:${repo.id}`,
    title: repo.name,
    note: repo.status === "online" ? null : repo.status === "starting" ? "Starting" : `Unavailable — ${repo.error ?? "no answer"}`,
    rows: [
      ...attention.filter((row) => (row.kind === "run" ? row.run.projectId : row.entry.projectId) === repo.id),
      ...model.runs.filter((r) => r.projectId === repo.id && r.class === "running").map((run) => ({ kind: "run" as const, run })),
      ...model.queued.filter((e) => e.projectId === repo.id).map((entry) => ({ kind: "queued" as const, entry })),
    ],
  }));
}

// ── Words ─────────────────────────────────────────────────────────────────

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "3 active, including 1 with no recent heartbeat". */
export function activeSummary(model: MonitorModel): string {
  const { active, noHeartbeat } = model.counts;
  if (active === 0) return "No active runs";
  return noHeartbeat > 0 ? `${active} active, including ${noHeartbeat} with no recent heartbeat` : `${active} active`;
}

/** "2 of 3 repositories online · gamma unavailable". */
export function reposFooter(model: MonitorModel): string {
  const online = model.repos.filter((r) => r.status === "online").length;
  const down = model.repos.filter((r) => r.status === "unavailable").map((r) => r.name);
  const head = `${online} of ${plural(model.repos.length, "repository", "repositories")} online`;
  return down.length ? `${head} · ${down.join(", ")} unavailable` : head;
}

export const RUN_CLASS_LABEL: Record<RunClass, string> = {
  running: "Running",
  "no-heartbeat": "No heartbeat",
  failed: "Failed",
};

export const START_SOURCE_LABEL: Record<StartSource, string> = {
  dashboard: "Started from dashboard",
  terminal: "Started from terminal",
  unknown: "Start source unknown",
};

/** "42s", "5m", "2h 5m". */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}

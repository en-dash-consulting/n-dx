import { describe, expect, it } from "vitest";

import {
  activeSummary,
  attentionRows,
  buildMonitor,
  classifyRun,
  groupRows,
  parseLiveAnswer,
  parseQueueAnswer,
  reposFooter,
  type LiveResult,
  type LiveRunRecord,
  type MonitorInput,
  type QueueResult,
} from "../../src/shared/monitor-model.js";
import type { HubProject, Workspace } from "../../src/shared/sidebar-model.js";

const NOW = Date.parse("2026-12-15T12:00:00.000Z");
const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

const worktree = (key: string, isAnchor: boolean, branch: string) => ({ key, name: key, path: `/code/${key}`, branch, isAnchor, isServed: isAnchor });

/** Shaped like `LiveRun` (packages/web/src/server/routes-live.ts). */
function liveRun(over: Record<string, unknown>): Record<string, unknown> {
  return {
    runId: "r1",
    taskId: "t1",
    taskTitle: "Long task title",
    epicChain: [],
    status: "running",
    branch: "main",
    worktree: worktree("alpha", true, "main"),
    startedAt: minutesAgo(5),
    finishedAt: null,
    turns: 3,
    tokens: { input: 1, output: 1, total: 2 },
    model: null,
    vendor: null,
    startedFrom: "terminal",
    pid: 100,
    pidAlive: true,
    lastActivityAt: minutesAgo(0),
    heartbeatAgeMs: 2_000,
    stale: false,
    liveness: "live",
    livenessReason: "pid alive",
    canEnd: false,
    criteriaTotal: null,
    assignee: null,
    lastProgress: null,
    loop: null,
    ...over,
  };
}

/** Shaped like `LiveSnapshot`. */
function liveAnswer(runs: unknown[], recent: unknown[] = [], queued: unknown[] = []): unknown {
  return {
    generatedAt: new Date(NOW).toISOString(),
    runs,
    jobs: [],
    queue: { next: [], starting: [], queued },
    machine: { slots: { scope: "machine", inUse: 1, max: 2, available: 1, level: "ok", queued: queued.length } },
    recent,
    counts: { running: runs.length, stale: 0, servedRunning: 0, servedStale: 0, jobs: 0, liveness: {} },
  };
}

/** Shaped like `PublicQueueSnapshot` (packages/web/src/hub/admission.ts). */
function queueAnswer(over: Record<string, unknown> = {}): unknown {
  return {
    entries: [],
    dropped: [],
    running: 0,
    freeMemoryBytes: 8e9,
    availableBytes: 8e9,
    pressure: "normal",
    limits: { maxSessions: 2, memoryFloorBytes: 1e9 },
    memoryPaused: false,
    ...over,
  };
}

const PROJECTS: HubProject[] = [
  { id: "alpha", name: "alpha", repoRoot: "/code/alpha", worktrees: ["/code/alpha", "/code/alpha-queue"], state: "healthy" },
  { id: "beta", name: "beta", repoRoot: "/code/beta", worktrees: ["/code/beta"], state: "healthy" },
  { id: "gamma", name: "gamma", repoRoot: "/code/gamma", worktrees: ["/code/gamma"], state: "stopped" },
];

const WORKSPACES = new Map<string, Workspace[] | null>([
  [
    "alpha",
    [
      { key: "alpha", path: "/code/alpha", branch: "main", isAnchor: true },
      { key: "alpha-queue", path: "/code/alpha-queue", branch: "feat/queue", isAnchor: false },
    ],
  ],
  ["beta", [{ key: "beta", path: "/code/beta", branch: "main", isAnchor: true }]],
]);

function live(body: unknown): LiveResult {
  const parsed = parseLiveAnswer(body);
  if (!parsed) throw new Error("fixture is not a live answer");
  return { ok: true, live: parsed };
}

function queue(body: unknown = queueAnswer()): QueueResult {
  const parsed = parseQueueAnswer(body);
  if (!parsed) throw new Error("fixture is not a queue answer");
  return { ok: true, queue: parsed };
}

function input(over: Partial<MonitorInput>): MonitorInput {
  return { now: NOW, projects: PROJECTS, workspaces: WORKSPACES, live: new Map(), queue: queue(), ...over };
}

const record = (over: Partial<LiveRunRecord>): LiveRunRecord => ({
  runId: "r",
  taskId: "t",
  title: "T",
  status: "running",
  branch: null,
  worktreeKey: "alpha",
  worktreeName: "alpha",
  isAnchor: true,
  startedAt: minutesAgo(1),
  finishedAt: null,
  startedFrom: null,
  heartbeatAgeMs: 1000,
  stale: false,
  liveness: "live",
  ...over,
});

describe("classifyRun", () => {
  it("separates running, no heartbeat and failed", () => {
    expect(classifyRun(record({}), NOW)).toBe("running");
    expect(classifyRun(record({ stale: true, liveness: "unknown" }), NOW)).toBe("no-heartbeat");
    expect(classifyRun(record({ liveness: "orphaned" }), NOW)).toBe("no-heartbeat");
    for (const status of ["failed", "timeout", "budget_exceeded", "error_transient"]) {
      expect(classifyRun(record({ status, finishedAt: minutesAgo(10) }), NOW)).toBe("failed");
    }
  });

  it("drops finished runs that need no row", () => {
    expect(classifyRun(record({ status: "completed", finishedAt: minutesAgo(1) }), NOW)).toBeNull();
    expect(classifyRun(record({ status: "cancelled", finishedAt: minutesAgo(1) }), NOW)).toBeNull();
    expect(classifyRun(record({ status: "failed", finishedAt: minutesAgo(61) }), NOW)).toBeNull();
    expect(classifyRun(record({ status: "failed", finishedAt: null }), NOW)).toBeNull();
  });
});

describe("parsers", () => {
  it("read the fields the monitor uses and skip malformed entries", () => {
    const parsed = parseLiveAnswer(liveAnswer([liveRun({ taskShortTitle: "Short" }), { runId: 3 }, null]));
    expect(parsed?.runs).toHaveLength(1);
    expect(parsed?.runs[0]).toMatchObject({ runId: "r1", title: "Short", worktreeKey: "alpha", isAnchor: true, startedFrom: "terminal" });
    expect(parseLiveAnswer({ error: "nope" })).toBeNull();
    expect(parseQueueAnswer({ projects: [] })).toBeNull();
    expect(parseQueueAnswer(queueAnswer({ entries: [{ projectId: "a" }], limits: null }))).toMatchObject({ entries: [], maxSessions: null });
  });
});

describe("buildMonitor", () => {
  it("keys runs by project + run id: a run in runs and recent counts once, with its final record", () => {
    const finished = liveRun({ status: "failed", finishedAt: minutesAgo(2), stale: false, liveness: null, startedFrom: null });
    const model = buildMonitor(input({ live: new Map([["alpha", live(liveAnswer([liveRun({}), liveRun({})], [finished]))]]) }));
    expect(model.runs).toHaveLength(1);
    expect(model.runs[0]).toMatchObject({ key: "alpha\u0000r1", class: "failed" });
    expect(model.counts).toMatchObject({ active: 0, failed: 1, attention: 1 });
  });

  it("the same run id in two projects is two runs", () => {
    const answer = liveAnswer([liveRun({})]);
    const model = buildMonitor(input({ live: new Map([["alpha", live(answer)], ["beta", live(answer)]]) }));
    expect(model.runs.map((r) => r.key)).toEqual(["alpha\u0000r1", "beta\u0000r1"]);
  });

  it("is rebuilt from the latest snapshots, so repeated polls never accumulate", () => {
    const answers = new Map([["alpha", live(liveAnswer([liveRun({})]))]]);
    const first = buildMonitor(input({ live: answers }));
    const second = buildMonitor(input({ live: answers }));
    expect(second.counts.active).toBe(first.counts.active);
    expect(second.counts.active).toBe(1);
  });

  it("labels worktree runs, counts stale runs as no heartbeat (not failed), and separates terminal from dashboard runs", () => {
    const model = buildMonitor(
      input({
        live: new Map([
          [
            "alpha",
            live(
              liveAnswer([
                liveRun({ runId: "a1", startedFrom: "dashboard" }),
                liveRun({ runId: "a2", worktree: worktree("alpha-queue", false, "feat/queue"), branch: "feat/queue" }),
              ]),
            ),
          ],
          ["beta", live(liveAnswer([liveRun({ runId: "b1", stale: true, liveness: "unknown", heartbeatAgeMs: 400_000, startedFrom: null })]))],
        ]),
      }),
    );
    const byId = new Map(model.runs.map((r) => [r.runId, r]));
    expect(byId.get("a1")).toMatchObject({ class: "running", startedFrom: "dashboard", worktreeKey: null, worktreeLabel: "main" });
    expect(byId.get("a2")).toMatchObject({ class: "running", startedFrom: "terminal", worktreeKey: "alpha-queue", worktreeLabel: "feat/queue" });
    expect(byId.get("b1")).toMatchObject({ class: "no-heartbeat", startedFrom: "unknown", quietMs: 400_000 });
    expect(model.counts).toMatchObject({ active: 3, noHeartbeat: 1, failed: 0, attention: 1, terminalRuns: 1 });
    expect(activeSummary(model)).toBe("3 active, including 1 with no recent heartbeat");
  });

  it("marks a project whose live read failed, or the hub reports down, unavailable; the others keep their runs", () => {
    const model = buildMonitor(
      input({
        live: new Map<string, LiveResult>([
          ["alpha", live(liveAnswer([liveRun({})]))],
          ["beta", { ok: false, error: "Its server did not answer (refused or timed out)." }],
        ]),
      }),
    );
    expect(model.repos.map((r) => [r.id, r.status, r.error])).toEqual([
      ["alpha", "online", null],
      ["beta", "unavailable", "Its server did not answer (refused or timed out)."],
      ["gamma", "unavailable", "Its server is stopped."],
    ]);
    expect(model.counts.active).toBe(1);
    expect(reposFooter(model)).toBe("1 of 3 repositories online · beta, gamma unavailable");
  });

  it("lists the hub queue in FIFO order with titles, worktrees, wait times and the reason", () => {
    const q = queueAnswer({
      entries: [
        { projectId: "alpha", workspace: "alpha-queue", taskId: "t9", enqueuedAt: minutesAgo(3), hasNotes: true },
        { projectId: "beta", workspace: null, taskId: "t8", enqueuedAt: minutesAgo(1) },
      ],
      running: 2,
    });
    const queuedTitles = [{ taskId: "t9", taskTitle: "Long", taskShortTitle: "Queued nine", epicChain: [], workspace: "alpha-queue", enqueuedAt: minutesAgo(3), mode: null, iterations: null }];
    const model = buildMonitor(input({ live: new Map([["alpha", live(liveAnswer([], [], queuedTitles))]]), queue: queue(q) }));
    expect(model.queued.map((e) => [e.position, e.repoName, e.worktreeLabel, e.title, e.waitMs, e.reason])).toEqual([
      [1, "alpha", "feat/queue", "Queued nine", 180_000, "at-capacity"],
      [2, "beta", "main", "Task t8", 60_000, "at-capacity"],
    ]);
    // Queued requests are not live processes.
    expect(model.counts).toMatchObject({ active: 0, queued: 2 });
    expect(model.hub.slots).toEqual({ inUse: 2, max: 2 });
  });

  it("names low memory over capacity, and plain waiting below the cap", () => {
    const entries = [{ projectId: "alpha", workspace: null, taskId: "t", enqueuedAt: minutesAgo(1) }];
    expect(buildMonitor(input({ queue: queue(queueAnswer({ entries, running: 2, memoryPaused: true })) })).queued[0].reason).toBe("low-memory");
    expect(buildMonitor(input({ queue: queue(queueAnswer({ entries, running: 0 })) })).queued[0].reason).toBe("waiting");
  });

  it("puts dropped entries on Attention with their error, and keeps the hub queue error when it did not answer", () => {
    const dropped = [{ projectId: "beta", workspace: null, taskId: "t7", enqueuedAt: minutesAgo(9), droppedAt: minutesAgo(4), status: 409, error: "Task is already running." }];
    const model = buildMonitor(input({ queue: queue(queueAnswer({ dropped })) }));
    expect(model.dropped).toEqual([expect.objectContaining({ projectId: "beta", error: "Task is already running.", droppedAt: minutesAgo(4) })]);
    expect(model.counts.attention).toBe(1);
    expect(attentionRows(model).map((r) => r.kind)).toEqual(["dropped"]);

    const down = buildMonitor(input({ queue: { ok: false, error: "The hub queue answered HTTP 500." } }));
    expect(down.hub).toEqual({ queueError: "The hub queue answered HTTP 500.", slots: null, memoryPaused: false });
    expect(down.queued).toEqual([]);
  });
});

describe("groupRows", () => {
  const model = buildMonitor(
    input({
      live: new Map([
        ["alpha", live(liveAnswer([liveRun({ runId: "a1" })], [liveRun({ runId: "a0", status: "timeout", finishedAt: minutesAgo(5) })]))],
        ["beta", live(liveAnswer([liveRun({ runId: "b1", stale: true })]))],
      ]),
      queue: queue(queueAnswer({ entries: [{ projectId: "beta", workspace: null, taskId: "t", enqueuedAt: minutesAgo(1) }] })),
    }),
  );
  const ids = (rows: ReturnType<typeof groupRows>[number]["rows"]) =>
    rows.map((row) => (row.kind === "run" ? row.run.runId : `${row.kind}:${row.entry.taskId}`));

  it("by status: Needs attention (failed before no heartbeat), Running, Queue", () => {
    const groups = groupRows(model, "status");
    expect(groups.map((g) => [g.title, ids(g.rows)])).toEqual([
      ["Needs attention", ["a0", "b1"]],
      ["Running", ["a1"]],
      ["Queue", ["queued:t"]],
    ]);
  });

  it("by repo: every repository, unavailable ones noted", () => {
    const groups = groupRows(model, "repo");
    expect(groups.map((g) => [g.title, ids(g.rows), g.note])).toEqual([
      ["alpha", ["a0", "a1"], null],
      ["beta", ["b1", "queued:t"], null],
      ["gamma", [], "Unavailable — Its server is stopped."],
    ]);
  });
});

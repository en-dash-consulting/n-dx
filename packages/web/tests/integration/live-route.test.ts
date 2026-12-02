/**
 * GET /api/live and its `live:changed` frames.
 *
 * Real git for the two-worktree fixture, because the acceptance claim is that
 * the counts agree with the worktrees pill (`GET /api/worktrees`, which asks
 * git) and the bottom bar's stuck-run number (`GET /api/status`) for the same
 * moment. The 25-worktree case counts work rather than timing it: a warm
 * answer must read no run file, which is what keeps it fast on any machine.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import type { ServerContext } from "../../src/server/types.js";
import {
  buildLiveSnapshot,
  clearLiveCaches,
  diffLiveSnapshots,
  handleLiveRoute,
  startLiveMonitor,
  LIVE_MONITOR_INTERVAL_MS,
  type LiveSnapshot,
  type LiveSources,
} from "../../src/server/routes-live.js";
import { clearWorktreesCache, collectWorktrees, runFileParseCountForTests } from "../../src/server/routes-worktrees.js";
import { clearStatusCache, handleStatusRoute, type ProjectStatus } from "../../src/server/routes-status.js";
import { analyzeProgressPath } from "../../src/server/domain-gateway.js";
import { handleLlmRoute } from "../../src/server/routes-llm.js";
import { setAvailableMemoryReaderForTests } from "../../src/server/routes-hench.js";
import { HUB_ADMISSION_HEADER, formatHubAdmissionHeader } from "../../src/shared/index.js";
import { startRouteTestServer, type RouteTestServer } from "../helpers/server-route-test-support.js";
import { removeTempDir } from "../helpers/temp-dir.js";
import { resolveStore, loadPrdModel } from "../../src/server/rex-gateway.js";

const MINUTE = 60_000;
const GIB = 1024 ** 3;

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

interface RunFixture {
  id: string;
  status: string;
  taskId?: string;
  startedAt: number;
  lastActivityAt?: number;
  finishedAt?: number;
  model?: string;
  tokens?: { input: number; output: number };
  events?: string[];
  pid?: number;
  /** Position in the invocation that started it, as hench records it. */
  loop?: { mode: string; iteration: number; max?: number };
}

/** A pid no process can hold: above every platform's pid limit, so `kill(pid, 0)` is ESRCH. */
const DEAD_PID = 2 ** 31 - 2;

function writeRun(worktree: string, run: RunFixture): void {
  const runsDir = join(worktree, ".hench", "runs");
  mkdirSync(runsDir, { recursive: true });
  let eventsPath: string | undefined;
  if (run.events) {
    eventsPath = join(runsDir, `${run.id}.events.jsonl`);
    writeFileSync(eventsPath, run.events.map((summary, i) => JSON.stringify({ kind: "tests_run", at: new Date(run.startedAt + i).toISOString(), summary }) + "\n").join(""));
  }
  writeFileSync(join(runsDir, `${run.id}.json`), JSON.stringify({
    id: run.id,
    taskId: run.taskId ?? `task-${run.id}`,
    taskTitle: `title ${run.id}`,
    status: run.status,
    startedAt: new Date(run.startedAt).toISOString(),
    ...(run.lastActivityAt !== undefined ? { lastActivityAt: new Date(run.lastActivityAt).toISOString() } : {}),
    ...(run.finishedAt !== undefined ? { finishedAt: new Date(run.finishedAt).toISOString() } : {}),
    turns: 3,
    model: run.model ?? "claude-sonnet-4-5",
    tokenUsage: run.tokens ?? { input: 1000, output: 200 },
    branch: "side",
    pid: run.pid ?? 4242,
    ...(run.loop ? { loop: run.loop } : {}),
    ...(eventsPath ? { eventsPath } : {}),
  }));
}

/** A PRD the server's cache would hold: epic → feature → task. */
function writePrd(worktree: string, taskIds: string[]): void {
  const cacheDir = join(worktree, ".rex", ".cache");
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(join(cacheDir, "prd.json"), JSON.stringify({
    schema: "rex/v1",
    title: "fixture",
    items: [{
      id: "epic-1", title: "Epic one", level: "epic", status: "in_progress",
      children: [{
        id: "feature-1", title: "Feature one", level: "feature", status: "in_progress", assignee: "Ann <ann@x.io>",
        children: [
          ...taskIds.map((id) => ({ id, title: `task ${id}`, level: "task", status: "in_progress", acceptanceCriteria: ["one", "two"] })),
          { id: "next-1", title: "Next task", level: "task", status: "pending", priority: "high" },
        ],
      }],
    }],
  }));
}

function ctxFor(projectDir: string, workspace?: string): ServerContext {
  return { projectDir, svDir: join(projectDir, ".sourcevision"), rexDir: join(projectDir, ".rex"), dev: false, workspace };
}

let tmpRoot: string;
let repo: string;
let linked: string;
let sources: LiveSources;

beforeAll(() => {
  tmpRoot = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-live-route-")));
  repo = join(tmpRoot, "main");
  mkdirSync(repo);
  git(repo, "init", "--quiet", "--initial-branch=main");
  writeFileSync(join(repo, ".gitignore"), ".hench/\n.rex/\n.sourcevision/\n");
  git(repo, "add", ".gitignore");
  git(repo, "commit", "--quiet", "-m", "root");
  linked = join(tmpRoot, "linked");
  git(repo, "worktree", "add", "--quiet", "-b", "side", linked);
  sources = {
    listWorkspaces: () => [
      { key: "main", path: repo, branch: "main", isAnchor: true },
      { key: "linked", path: linked, branch: "side", isAnchor: false },
    ],
    memoryFloorBytes: () => 1,
    // The progress files below record this test process's pid; stand it in for an analyze.
    processCommandLine: () => "node /repo/packages/sourcevision/dist/cli/index.js analyze .",
  };
});

afterAll(async () => {
  if (tmpRoot) await removeTempDir(tmpRoot);
});

beforeEach(() => {
  clearLiveCaches();
  clearWorktreesCache();
  clearStatusCache();
});

describe("GET /api/live", () => {
  let server: RouteTestServer;
  const now = Date.now();

  beforeAll(async () => {
    // Served worktree: one fresh run, one stale, one finished recently, one long ago.
    writeRun(repo, { id: "fresh", status: "running", taskId: "task-a", startedAt: now - 2 * MINUTE, lastActivityAt: now - 10_000, events: ["Brief loaded", "Ran 12 tests"], pid: process.pid, loop: { mode: "iterations", iteration: 2, max: 5 } });
    writeRun(repo, { id: "stuck", status: "running", startedAt: now - 30 * MINUTE, lastActivityAt: now - 10 * MINUTE, loop: { mode: "loop", iteration: 7 } });
    // Killed hard: the record still says running with a fresh heartbeat.
    writeRun(repo, { id: "ghost", status: "running", startedAt: now - 3 * MINUTE, lastActivityAt: now - 5_000, pid: DEAD_PID });
    writeRun(repo, { id: "done", status: "completed", startedAt: now - 20 * MINUTE, finishedAt: now - 10 * MINUTE });
    writeRun(repo, { id: "old", status: "completed", startedAt: now - 3 * 60 * MINUTE, finishedAt: now - 2 * 60 * MINUTE });
    writePrd(repo, ["task-a"]);
    // Another worktree: one abandoned record (its pid is gone), and an analysis started from a terminal.
    writeRun(linked, { id: "elsewhere", status: "running", startedAt: now - MINUTE, lastActivityAt: now - 5_000, pid: DEAD_PID });
    const progressFile = analyzeProgressPath(join(linked, ".sourcevision"));
    mkdirSync(dirname(progressFile), { recursive: true });
    writeFileSync(progressFile, JSON.stringify({
      version: 1, pid: process.pid, status: "running", mode: "generative", scope: null,
      startedAt: new Date(now - MINUTE).toISOString(), updatedAt: new Date(now).toISOString(),
      phase: { index: 3, name: "Zones", total: 6 }, phases: [], pass: null,
      batch: { label: "zone batches", done: 2, total: 5 },
      judgmentCache: { hits: 0, misses: 0 },
      llm: { calls: 1, inputTokens: 10, outputTokens: 5, durationMs: 1, byTaskClass: {} },
    }));

    server = await startRouteTestServer(async (req, res) => {
      if (await handleLiveRoute(req, res, ctxFor(repo, "main"), sources)) return true;
      return handleStatusRoute(req, res, ctxFor(repo, "main"));
    });
  });

  afterAll(async () => {
    await server?.close();
  });

  async function fetchLive(): Promise<LiveSnapshot> {
    const res = await fetch(`${server.baseUrl}/api/live`);
    expect(res.status).toBe(200);
    return (await res.json()) as LiveSnapshot;
  }

  it("lists running runs from every worktree, not only the served one", async () => {
    const live = await fetchLive();
    expect(live.runs.map((r) => r.runId).sort()).toEqual(["elsewhere", "fresh", "ghost", "stuck"]);
    expect(live.runs.find((r) => r.runId === "elsewhere")?.worktree).toMatchObject({ key: "linked", isServed: false, branch: "side" });
  });

  it("describes each run: chain, branch, origin, heartbeat, staleness, last progress", async () => {
    const live = await fetchLive();
    const fresh = live.runs.find((r) => r.runId === "fresh")!;
    expect(fresh).toMatchObject({
      taskId: "task-a",
      taskTitle: "title fresh",
      epicChain: [
        { id: "epic-1", title: "Epic one", itemType: "epic" },
        { id: "feature-1", title: "Feature one", itemType: "feature" },
      ],
      branch: "side",
      criteriaTotal: 2,
      // The task names no assignee of its own; its feature's is who it is for.
      assignee: "Ann <ann@x.io>",
      turns: 3,
      model: "claude-sonnet-4-5",
      startedFrom: "terminal",
      pid: process.pid,
      stale: false,
      lastProgress: "Ran 12 tests",
      tokens: { input: 1000, output: 200, total: 1200 },
    });
    expect(fresh.heartbeatAgeMs).not.toBeNull();
    expect(live.runs.find((r) => r.runId === "stuck")?.stale).toBe(true);
  });

  it("reports each running run's position in the loop that started it", async () => {
    const live = await fetchLive();
    // --iterations=N knows its length, so it reports a max.
    expect(live.runs.find((r) => r.runId === "fresh")?.loop).toEqual({ mode: "iterations", iteration: 2, max: 5 });
    // --loop runs until the tree is empty: a position, but no end to count towards.
    expect(live.runs.find((r) => r.runId === "stuck")?.loop).toEqual({ mode: "loop", iteration: 7, max: null });
  });

  it("reports no loop position for a run started on its own", async () => {
    const live = await fetchLive();
    expect(live.runs.find((r) => r.runId === "ghost")?.loop).toBeNull();
    expect(live.runs.find((r) => r.runId === "elsewhere")?.loop).toBeNull();
  });

  it("reports a running record whose pid is dead as pidAlive false, without making it stale", async () => {
    const live = await fetchLive();
    expect(live.runs.find((r) => r.runId === "ghost")).toMatchObject({ pid: DEAD_PID, pidAlive: false, stale: false });
    expect(live.counts.stale).toBe(1);
    expect(live.recent.find((r) => r.runId === "done")?.pidAlive).toBeNull();
  });

  it("lists runs finished in the last hour and drops older ones", async () => {
    const live = await fetchLive();
    expect(live.recent.map((r) => r.runId)).toEqual(["done"]);
    expect(live.recent[0]).toMatchObject({ startedFrom: null, stale: false, pid: null });
  });

  it("lists an analysis started from a terminal, with its progress", async () => {
    const live = await fetchLive();
    const job = live.jobs.find((j) => j.kind === "sv-analyze");
    expect(job).toMatchObject({
      id: "sv-analyze:linked",
      startedFrom: "terminal",
      worktree: { key: "linked" },
      detail: "phase 3/6 Zones · zone batches 2/5",
    });
    expect(job?.progress?.running).toBe(true);
  });

  it("queues the next actionable task and fills the machine strip", async () => {
    const live = await fetchLive();
    expect(live.queue.next.map((t) => t.id)).toEqual(["next-1"]);
    expect(live.queue.next[0]?.epicChain.map((l) => l.id)).toEqual(["epic-1", "feature-1"]);
    // A v1 tree has no change: the row keeps its bare title.
    expect(live.queue.next[0]?.rowText).toBe("Next task");
    expect(live.machine.worktrees).toEqual({ total: 2, withLiveRun: 1 });
    expect(live.machine.memory.floorBytes).toBe(1);
    expect(live.machine.memory.belowFloor).toBe(false);
    // Only "fresh" is judged live; the stuck, ghost and abandoned records hold no slot.
    expect(live.machine.slots).toMatchObject({ scope: "repository", inUse: 1, queued: 0 });
    expect(live.machine.spend.inFlightTokens).toBe(4800);
    expect(live.machine.spend.inFlightUsd).toBeGreaterThan(0);
  });

  it("counts a worktree as having a live run by verdict, not by the record's status", async () => {
    const live = await fetchLive();
    // One executing run in main; linked holds only an abandoned record. Both say "running".
    expect(live.runs.find((r) => r.runId === "fresh")?.liveness).toBe("live");
    expect(live.runs.find((r) => r.runId === "elsewhere")?.liveness).toBe("orphaned");
    expect(live.machine.worktrees.withLiveRun).toBe(1);
    // The raw status count behind GET /api/worktrees is unchanged.
    const worktrees = await collectWorktrees(repo);
    expect(worktrees.find((wt) => wt.path === linked)?.runs.running).toBe(1);
  });

  it("agrees with the worktrees pill and the bottom bar's stuck-run number", async () => {
    const live = await fetchLive();
    const worktrees = await collectWorktrees(repo);
    const pillRunning = worktrees.reduce((n, wt) => n + wt.runs.running, 0);
    const status = (await (await fetch(`${server.baseUrl}/api/status`)).json()) as ProjectStatus;

    expect(live.counts.running).toBe(pillRunning);
    expect(live.counts.running).toBe(4);
    expect(live.counts.servedStale).toBe(status.hench.staleRuns);
    expect(live.counts.servedRunning).toBe(status.hench.activeRuns);
    expect(live.counts.stale).toBe(1);
  });
});

describe("v2 next work", () => {
  it("uses v2 selection on the fixture, excluding the Inbox and ordering by change priority", async () => {
    const root = mkdtempSync(join(tmpdir(), "ndx-live-v2-"));
    try {
      const rexDir = join(root, ".rex");
      cpSync(join(import.meta.dirname, "../../../rex/tests/fixtures/v2-tree"), rexDir, { recursive: true });
      const store = await resolveStore(rexDir);
      const doc = await store.loadDocument();
      const pending = (id: string, title: string, priority: string, needsPlacement = false) => ({ id, title, type: "change", level: "epic", status: "pending", priority, needsPlacement });
      doc.items.push(
        pending("low", "Low priority", "low") as never,
        pending("inbox", "Do it (Inbox)", "critical", true) as never,
        pending("high", "High priority", "high") as never,
      );
      mkdirSync(join(rexDir, ".cache"));
      writeFileSync(join(rexDir, ".cache/prd.json"), JSON.stringify({ ...doc, product: (await loadPrdModel(rexDir)).tree.product }));
      clearLiveCaches();
      const live = buildLiveSnapshot(ctxFor(root), { listWorkspaces: () => [], memoryFloorBytes: () => null });
      const ids = live.queue.next.map((item) => item.id);
      expect(ids).not.toContain("inbox");
      expect(ids).toContain("high");
      expect(ids.indexOf("high")).toBeLessThan(ids.indexOf("low"));
      // A task-less change runs as one task; a task names the change it sits in.
      expect(live.queue.next.find((item) => item.id === "high")?.rowText).toBe("High priority · runs as one task");
      for (const item of live.queue.next.filter((n) => n.epicChain.some((l) => l.itemType === "change"))) {
        const change = [...item.epicChain].reverse().find((l) => l.itemType === "change")!;
        expect(item.rowText).toBe(`${item.title} · in ${change.title}`);
      }

      // A card names work by its short title; an item without one keeps its title, whole.
      const LONG = "Add the Apple Pay button to the Safari checkout page for returning shoppers on mobile";
      doc.items.push(
        { ...pending("named", LONG, "critical"), shortTitle: "Apple Pay on Safari" } as never,
        pending("unnamed", `${LONG} again`, "critical") as never,
      );
      writeFileSync(join(rexDir, ".cache/prd.json"), JSON.stringify({ ...doc, product: (await loadPrdModel(rexDir)).tree.product }));
      clearLiveCaches();
      const renamed = buildLiveSnapshot(ctxFor(root), { listWorkspaces: () => [], memoryFloorBytes: () => null });
      expect(renamed.queue.next.find((item) => item.id === "named")).toMatchObject({ title: LONG, rowText: "Apple Pay on Safari · runs as one task" });
      expect(renamed.queue.next.find((item) => item.id === "unnamed")?.rowText).toBe(`${LONG} again · runs as one task`);
    } finally {
      clearLiveCaches();
      await removeTempDir(root);
    }
  });
});

describe("GET /api/live machine.llm", () => {
  let project: string;
  let server: RouteTestServer;

  beforeEach(async () => {
    project = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-live-llm-")));
    const solo: LiveSources = { listWorkspaces: () => [{ key: "solo", path: project, branch: "main", isAnchor: true }], memoryFloorBytes: () => null };
    server = await startRouteTestServer(async (req, res) => {
      if (await handleLiveRoute(req, res, ctxFor(project, "solo"), solo)) return true;
      return handleLlmRoute(req, res, ctxFor(project, "solo"));
    });
  });

  afterEach(async () => {
    await server?.close();
    await removeTempDir(project);
  });

  async function liveLlm(): Promise<LiveSnapshot["machine"]["llm"]> {
    return ((await (await fetch(`${server.baseUrl}/api/live`)).json()) as LiveSnapshot).machine.llm;
  }

  async function effectiveAgent(): Promise<{ vendor: string; model: string }> {
    const { effective } = (await (await fetch(`${server.baseUrl}/api/llm/config`)).json()) as { effective: { vendor: string; model: string } };
    return { vendor: effective.vendor, model: effective.model };
  }

  it("reports the default vendor and the configured claude model when llm.vendor is unset", async () => {
    writeFileSync(join(project, ".n-dx.json"), JSON.stringify({ llm: { claude: { model: "claude-opus-4-6" } } }));
    expect(await liveLlm()).toEqual({ vendor: "claude", model: "claude-opus-4-6" });
  });

  it("reports a hench.models override, matching the effective block of GET /api/llm/config", async () => {
    writeFileSync(join(project, ".n-dx.json"), JSON.stringify({ llm: { claude: { model: "claude-sonnet-4-5" } }, hench: { models: { claude: "claude-opus-4-6" } } }));
    const live = await liveLlm();
    expect(live).toEqual({ vendor: "claude", model: "claude-opus-4-6" });
    expect(live).toEqual(await effectiveAgent());
  });
});

describe("GET /api/live machine.slots", () => {
  let root: string;
  let served: string;
  let other: string;
  let server: RouteTestServer;

  beforeAll(async () => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-live-slots-")));
    served = join(root, "served");
    other = join(root, "other");
    mkdirSync(served);
    mkdirSync(other);
    writeFileSync(join(served, ".n-dx.json"), "{}");
    // A terminal-started run, executing (this process holds its pid), in a worktree the server does not serve.
    writeRun(other, { id: "terminal", status: "running", startedAt: Date.now() - MINUTE, lastActivityAt: Date.now() - 5_000, pid: process.pid });
    const slotSources: LiveSources = {
      listWorkspaces: () => [
        { key: "served", path: served, branch: "main", isAnchor: true },
        { key: "other", path: other, branch: "side", isAnchor: false },
      ],
      memoryFloorBytes: () => null,
    };
    server = await startRouteTestServer((req, res) => handleLiveRoute(req, res, ctxFor(served, "served"), slotSources));
  });

  afterAll(async () => {
    await server?.close();
    if (root) await removeTempDir(root);
  });

  async function slots(headers: Record<string, string> = {}): Promise<LiveSnapshot["machine"]["slots"]> {
    return ((await (await fetch(`${server.baseUrl}/api/live`, { headers })).json()) as LiveSnapshot).machine.slots;
  }

  it("standalone, counts a live terminal-started run in another worktree against this repository's limit", async () => {
    expect(await slots()).toMatchObject({ scope: "repository", inUse: 1, max: 3, available: 2, queued: 0 });
  });

  it("behind the hub, reports the admission gate's sessions, cap and queue instead", async () => {
    const header = formatHubAdmissionHeader({ running: 4, maxSessions: 4, queued: 2 });
    expect(await slots({ [HUB_ADMISSION_HEADER]: header })).toEqual({
      scope: "machine", inUse: 4, max: 4, available: 0, level: "at_limit", queued: 2,
    });
  });

  it("behind the hub, never reports fewer runs in use than the repository's live run list", async () => {
    const header = formatHubAdmissionHeader({ running: 0, maxSessions: 3, queued: 1 });
    expect(await slots({ [HUB_ADMISSION_HEADER]: header })).toEqual({
      scope: "machine", inUse: 1, max: 3, available: 2, level: "moderate", queued: 1,
    });
  });

  it("ignores a malformed admission header", async () => {
    expect((await slots({ [HUB_ADMISSION_HEADER]: "{\"running\":-1}" })).scope).toBe("repository");
  });
});

describe("GET /api/live queue.queued", () => {
  let root: string;
  let served: string;
  let server: RouteTestServer;

  beforeAll(async () => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-live-queued-")));
    served = join(root, "served");
    mkdirSync(served);
    writePrd(served, ["task-a"]);
    const queueSources: LiveSources = {
      listWorkspaces: () => [{ key: "served", path: served, branch: "main", isAnchor: true }],
      memoryFloorBytes: () => null,
    };
    server = await startRouteTestServer((req, res) => handleLiveRoute(req, res, ctxFor(served, "served"), queueSources));
  });

  afterAll(async () => {
    await server?.close();
    if (root) await removeTempDir(root);
  });

  async function queued(headers: Record<string, string> = {}): Promise<LiveSnapshot["queue"]["queued"]> {
    return ((await (await fetch(`${server.baseUrl}/api/live`, { headers })).json()) as LiveSnapshot).queue.queued;
  }

  function header(queue: Array<Record<string, unknown>>): Record<string, string> {
    return {
      [HUB_ADMISSION_HEADER]: formatHubAdmissionHeader({
        running: 1,
        maxSessions: 2,
        queued: queue.length,
        queue: queue as never,
      }),
    };
  }

  it("is empty standalone — without a hub there is no gate and nothing queues", async () => {
    expect(await queued()).toEqual([]);
  });

  it("lists the execute requests the hub has queued for this project, named from the PRD", async () => {
    const list = await queued(header([
      { taskId: "task-a", workspace: null, enqueuedAt: "2026-10-14T10:00:00.000Z" },
      { taskId: "next-1", workspace: "side", enqueuedAt: "2026-10-14T10:01:00.000Z", mode: "iterations", iterations: 3 },
    ]));
    expect(list).toEqual([
      {
        taskId: "task-a",
        taskTitle: "task task-a",
        epicChain: [
          { id: "epic-1", title: "Epic one", itemType: "epic" },
          { id: "feature-1", title: "Feature one", itemType: "feature" },
        ],
        workspace: null,
        enqueuedAt: "2026-10-14T10:00:00.000Z",
        mode: null,
        iterations: null,
      },
      {
        taskId: "next-1",
        taskTitle: "Next task",
        epicChain: [
          { id: "epic-1", title: "Epic one", itemType: "epic" },
          { id: "feature-1", title: "Feature one", itemType: "feature" },
        ],
        workspace: "side",
        enqueuedAt: "2026-10-14T10:01:00.000Z",
        mode: "iterations",
        iterations: 3,
      },
    ]);
  });

  it("still lists a request whose task this PRD does not know — it is holding a slot either way", async () => {
    const list = await queued(header([{ taskId: "ghost-task", workspace: null, enqueuedAt: "2026-10-14T10:00:00.000Z" }]));
    expect(list).toEqual([
      { taskId: "ghost-task", taskTitle: null, epicChain: [], workspace: null, enqueuedAt: "2026-10-14T10:00:00.000Z", mode: null, iterations: null },
    ]);
  });

  it("is empty behind a hub whose queue holds nothing for this project, though others wait", async () => {
    const res = await fetch(`${server.baseUrl}/api/live`, {
      headers: { [HUB_ADMISSION_HEADER]: formatHubAdmissionHeader({ running: 1, maxSessions: 2, queued: 4, queue: [] }) },
    });
    const live = (await res.json()) as LiveSnapshot;
    expect(live.queue.queued).toEqual([]);
    // The count stays machine-wide: this project is waiting behind other projects' runs.
    expect(live.machine.slots.queued).toBe(4);
  });

  it("is empty behind a hub too old to send a queue, which says nothing about this project", async () => {
    expect(await queued({ [HUB_ADMISSION_HEADER]: formatHubAdmissionHeader({ running: 1, maxSessions: 2, queued: 3 }) })).toEqual([]);
  });

  // Counting work rather than timing it: the acceptance claim is that the
  // queue is served from cached data, and a parse count is exact on every
  // machine where a millisecond budget is a bet on the load. Same reason the
  // 25-worktree case below counts run-file reads. See TESTING.md, Family 2.
  it("adds no filesystem read to the request — the queue is laid over cached data", async () => {
    const headers = header([{ taskId: "task-a", workspace: null, enqueuedAt: "2026-10-14T10:00:00.000Z" }]);
    writeRun(served, { id: "warm", status: "running", startedAt: Date.now() - MINUTE, lastActivityAt: Date.now() - 5_000, pid: process.pid });
    clearLiveCaches();
    clearWorktreesCache();
    await fetch(`${server.baseUrl}/api/live`, { headers }); // warm both caches
    const warmed = runFileParseCountForTests();
    expect(await queued(headers)).toHaveLength(1);
    expect(runFileParseCountForTests()).toBe(warmed);
  });
});

describe("GET /api/live machine.memory", () => {
  let root: string;
  let src: LiveSources;

  beforeEach(async () => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-live-memory-")));
    src = { listWorkspaces: () => [{ key: "solo", path: root, branch: "main", isAnchor: true }], memoryFloorBytes: () => 2 * GIB };
  });

  afterEach(async () => {
    setAvailableMemoryReaderForTests(null);
    if (root) await removeTempDir(root);
  });

  it("reports the macOS available reading, not os.freemem(), and clears belowFloor against the real floor", () => {
    // The bug: os.freemem() read 144 MB free against the hub's 2 GB floor while
    // ~3.9 GB was reclaimable, so the tile warned on a healthy machine.
    setAvailableMemoryReaderForTests(() => ({
      availableBytes: Math.round(3.9 * GIB),
      totalBytes: 16 * GIB,
      pressure: "normal",
      source: "darwin:vm_stat+sysctl",
    }));
    const snapshot = buildLiveSnapshot(ctxFor(root, "solo"), src);
    expect(snapshot.machine.memory.availableBytes).toBe(Math.round(3.9 * GIB));
    expect(snapshot.machine.memory.pressure).toBe("normal");
    expect(snapshot.machine.memory.belowFloor).toBe(false);
  });

  it("never flags an unknown reading, including when freeBytes is null (null <= floor is true in JS)", () => {
    setAvailableMemoryReaderForTests(() => ({
      availableBytes: null,
      totalBytes: 16 * GIB,
      pressure: "unknown",
      source: "darwin:unavailable",
    }));
    const snapshot = buildLiveSnapshot(ctxFor(root, "solo"), src);
    expect(snapshot.machine.memory.availableBytes).toBeNull();
    expect(snapshot.machine.memory.freeBytes).toBeNull();
    expect(snapshot.machine.memory.pressure).toBe("unknown");
    expect(snapshot.machine.memory.belowFloor).toBe(false);
  });
});

describe("25 worktrees", () => {
  let root: string;
  afterEach(async () => {
    if (root) await removeTempDir(root);
  });

  it("answers warm without reading a single run file", () => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-live-scale-")));
    const now = Date.now();
    const workspaces = Array.from({ length: 25 }, (_, i) => {
      const path = join(root, `wt-${i}`);
      mkdirSync(path);
      for (let r = 0; r < 20; r++) {
        writeRun(path, r === 0
          ? { id: `wt${i}-run${r}`, status: "running", startedAt: now - MINUTE, lastActivityAt: now - 1_000 }
          : { id: `wt${i}-run${r}`, status: "completed", startedAt: now - 5 * 60 * MINUTE, finishedAt: now - 4 * 60 * MINUTE });
      }
      return { key: `wt-${i}`, path, branch: `b${i}`, isAnchor: i === 0 };
    });
    const scaleSources: LiveSources = { listWorkspaces: () => workspaces, memoryFloorBytes: () => null };
    const ctx = ctxFor(workspaces[0]!.path, "wt-0");

    const cold = buildLiveSnapshot(ctx, scaleSources, now);
    expect(cold.runs).toHaveLength(25);
    expect(cold.counts.running).toBe(25);
    expect(runFileParseCountForTests()).toBe(500);

    const warm = buildLiveSnapshot(ctx, scaleSources, now);
    expect(warm.counts).toEqual(cold.counts);
    expect(runFileParseCountForTests()).toBe(500);
  });
});

describe("PRD index cache", () => {
  let root: string;
  afterEach(async () => {
    if (root) await removeTempDir(root);
  });

  function epicTitle(snapshot: LiveSnapshot): string | undefined {
    return snapshot.runs[0]?.epicChain[0]?.title;
  }

  it("re-parses only when prd.json's mtime or size changes, not on a timer", () => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-live-prd-")));
    const now = Date.now();
    writeRun(root, { id: "r1", status: "running", taskId: "task-a", startedAt: now - MINUTE, lastActivityAt: now - 1_000 });
    writePrd(root, ["task-a"]);
    const prdPath = join(root, ".rex", ".cache", "prd.json");
    const original = readFileSync(prdPath, "utf-8");
    // Pin a whole-millisecond mtime so restoring it later reproduces it exactly.
    const mtime = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
    utimesSync(prdPath, mtime, mtime);
    const src: LiveSources = { listWorkspaces: () => [{ key: "solo", path: root, branch: "main", isAnchor: true }], memoryFloorBytes: () => null };
    const ctx = ctxFor(root, "solo");

    expect(epicTitle(buildLiveSnapshot(ctx, src, now))).toBe("Epic one");

    // Same size, same mtime, hours later: the old parse stands.
    writeFileSync(prdPath, original.replace("Epic one", "Epic two"));
    utimesSync(prdPath, mtime, mtime);
    expect(epicTitle(buildLiveSnapshot(ctx, src, now + 3 * 60 * MINUTE))).toBe("Epic one");

    // A changed mtime is re-read.
    const later = new Date(mtime.getTime() + 5_000);
    utimesSync(prdPath, later, later);
    expect(epicTitle(buildLiveSnapshot(ctx, src, now + 3 * 60 * MINUTE))).toBe("Epic two");

    // So is a changed size.
    writeFileSync(prdPath, original.replace("Epic one", "Epic three"));
    utimesSync(prdPath, later, later);
    expect(epicTitle(buildLiveSnapshot(ctx, src, now + 3 * 60 * MINUTE))).toBe("Epic three");
  });

  it("reports no chain for a worktree without a cached prd.json, even when a legacy prd.json exists", () => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-live-prd-none-")));
    const now = Date.now();
    writeRun(root, { id: "r1", status: "running", taskId: "task-a", startedAt: now - MINUTE, lastActivityAt: now - 1_000 });
    mkdirSync(join(root, ".rex"), { recursive: true });
    writeFileSync(join(root, ".rex", "prd.json"), JSON.stringify({
      schema: "rex/v1", title: "stale",
      items: [{ id: "task-a", title: "old", level: "task", status: "pending" }],
    }));
    const src: LiveSources = { listWorkspaces: () => [{ key: "solo", path: root, branch: "main", isAnchor: true }], memoryFloorBytes: () => null };
    const snapshot = buildLiveSnapshot(ctxFor(root, "solo"), src, now);
    expect(snapshot.runs[0]?.epicChain).toEqual([]);
    expect(snapshot.queue.next).toEqual([]);
  });
});

describe("task short titles", () => {
  let root: string;
  afterEach(async () => {
    if (root) await removeTempDir(root);
  });

  it("carries a run's task short title beside its recorded title, and nothing for a task without one", () => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-live-short-")));
    const now = Date.now();
    writeRun(root, { id: "named", status: "running", taskId: "task-a", startedAt: now - MINUTE, lastActivityAt: now - 1_000 });
    writeRun(root, { id: "plain", status: "running", taskId: "task-b", startedAt: now - MINUTE, lastActivityAt: now - 1_000 });
    writeRun(root, { id: "gone", status: "running", taskId: "not-in-prd", startedAt: now - MINUTE, lastActivityAt: now - 1_000 });
    writePrd(root, ["task-a", "task-b"]);
    const prdPath = join(root, ".rex", ".cache", "prd.json");
    writeFileSync(prdPath, readFileSync(prdPath, "utf-8").replace('"title":"task task-a"', '"title":"task task-a","shortTitle":"Short A"'));
    const src: LiveSources = { listWorkspaces: () => [{ key: "solo", path: root, branch: "main", isAnchor: true }], memoryFloorBytes: () => null };

    const runs = new Map(buildLiveSnapshot(ctxFor(root, "solo"), src, now).runs.map((run) => [run.runId, run]));

    expect(runs.get("named")).toMatchObject({ taskTitle: "title named", taskShortTitle: "Short A" });
    expect(runs.get("plain")?.taskShortTitle).toBeUndefined();
    expect(runs.get("gone")?.taskShortTitle).toBeUndefined();
  });
});

describe("live:changed frames", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("fires when a run starts, goes stale, and finishes — and not otherwise", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "ndx-live-frames-")));
    const workspace = { key: "solo", path: root, branch: "main", isAnchor: true };
    const frames: Array<Record<string, unknown>> = [];
    const interval = startLiveMonitor(
      ctxFor(root, "solo"),
      { listWorkspaces: () => [workspace], memoryFloorBytes: () => null },
      (frame) => { frames.push(frame as Record<string, unknown>); },
    );
    try {
      vi.advanceTimersByTime(LIVE_MONITOR_INTERVAL_MS);
      expect(frames).toEqual([]);

      const startedAt = Date.now();
      writeRun(root, { id: "r1", status: "running", startedAt, lastActivityAt: startedAt });
      vi.advanceTimersByTime(LIVE_MONITOR_INTERVAL_MS);
      expect(frames).toHaveLength(1);
      expect(frames[0]).toMatchObject({ type: "live:changed", started: ["run:r1"], finished: [], stale: [], counts: { running: 1 } });

      vi.setSystemTime(startedAt + 6 * MINUTE);
      vi.advanceTimersByTime(LIVE_MONITOR_INTERVAL_MS);
      expect(frames).toHaveLength(2);
      expect(frames[1]).toMatchObject({ started: [], finished: [], stale: ["run:r1"] });

      writeRun(root, { id: "r1", status: "completed", startedAt, finishedAt: Date.now() });
      vi.advanceTimersByTime(LIVE_MONITOR_INTERVAL_MS);
      expect(frames).toHaveLength(3);
      expect(frames[2]).toMatchObject({ started: [], finished: ["run:r1"], counts: { running: 0 } });

      vi.advanceTimersByTime(LIVE_MONITOR_INTERVAL_MS);
      expect(frames).toHaveLength(3);
    } finally {
      clearInterval(interval);
      await removeTempDir(root);
    }
  });

  it("diffs starts and finishes of jobs as well as runs", () => {
    const empty = { runs: [], jobs: [], queue: { next: [], starting: [] } } as unknown as LiveSnapshot;
    const withJob = { ...empty, jobs: [{ id: "ci:main" }] } as unknown as LiveSnapshot;
    expect(diffLiveSnapshots(empty, withJob)).toEqual({ started: ["job:ci:main"], finished: [], stale: [] });
    expect(diffLiveSnapshots(withJob, empty)).toEqual({ started: [], finished: ["job:ci:main"], stale: [] });
  });
});

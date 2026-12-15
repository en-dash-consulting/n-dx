/**
 * The hand-over for an update (`POST /api/hub/handover { forUpdate, holder }`)
 * through a real hub, with fake project servers.
 *
 * - Refused, changing nothing, without that holder's hold or while anything
 *   is live, a paused loop the hub has not taken included.
 * - Granted: held loops are swept into the queue, the queue, its dropped
 *   entries and paused epic-by-epic runs are written, and from then on the
 *   hub forwards no execute, command or MCP request — until the hold ends.
 * - The next hub on the same home and port gives each server back its held
 *   runs and epic-by-epic runs once it is healthy, keeps the entries of a
 *   project that did not come back as dropped with why, and runs the rest in
 *   their order.
 *
 * The same with real project servers and a real held loop is
 * tests/integration/hub-update-restart.test.ts.
 *
 * @see packages/web/src/hub/hub.ts — Hub.handOver, Hub.restoreHandedOver
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { registryPath, startHub } from "../../src/hub/index.js";
import type { HubHandle, ProjectRecord } from "../../src/hub/index.js";
import { SESSION_HANDOVER_FILE } from "../../src/hub/session-handover.js";
import { removeTempDir } from "../helpers/temp-dir.js";

interface FakeChild {
  server: Server;
  port: number;
  dir: string;
  /** Execute bodies answered, in order. */
  executed: Array<Record<string, unknown>>;
  /** Every other request, as `METHOD path`. */
  seen: string[];
  liveWork: Record<string, unknown>;
  /** What the next held/take hands over. */
  held: Array<Record<string, unknown>>;
  /** Bodies of held/restore and handover/restore requests. */
  restoredHeld: Array<Record<string, unknown>>;
  restoredEpics: Array<{ workspace: string | null; body: Record<string, unknown> }>;
  pausedEpics: Array<Record<string, unknown>>;
  changes: EventEmitter;
}

const IDLE_WORK = {
  mcpSessions: { rex: 0, sourcevision: 0 },
  mcp: { open: 0, active: 0 },
  sidecarTurns: { worktree: 0, hub: 0 },
  runs: 0,
  commands: 0,
  pausedRuns: 0,
};

async function startFakeChild(dir: string, port = 0): Promise<FakeChild> {
  const child: Omit<FakeChild, "server" | "port"> = {
    dir,
    executed: [],
    seen: [],
    liveWork: { ...IDLE_WORK },
    held: [],
    restoredHeld: [],
    restoredEpics: [],
    pausedEpics: [],
    changes: new EventEmitter(),
  };
  const server = createServer((req, res) => {
    const url = (req.url || "/").split("?")[0];
    let text = "";
    req.on("data", (c) => { text += c; });
    req.on("end", () => {
      const body = (text ? JSON.parse(text) : {}) as Record<string, unknown>;
      const json = (status: number, answer: unknown): void => {
        const out = JSON.stringify(answer);
        res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(out) });
        res.end(out);
        child.changes.emit("change");
      };
      if (url === "/api/status") return json(200, { projectDir: dir });
      if (url === "/api/hench/execute/status") return json(200, { executions: [] });
      if (url === "/api/live-work") return json(200, child.liveWork);
      if (url === "/api/hench/execute/check") return json(200, { ok: true });
      if (url === "/api/hench/execute/held/take") return json(200, { held: child.held.splice(0) });
      if (url === "/api/hench/execute/held/restore") {
        child.restoredHeld.push(body);
        return json(200, { restored: (body.held as unknown[]).length });
      }
      if (url === "/api/rex/execute/handover/export") return json(200, { runs: child.pausedEpics });
      if (url === "/api/rex/execute/handover/restore") {
        const ws = req.headers["x-ndx-workspace"];
        child.restoredEpics.push({ workspace: typeof ws === "string" ? ws : null, body });
        return json(200, { ok: true });
      }
      if (url === "/api/hench/execute") {
        child.executed.push(body);
        return json(200, { taskId: body.taskId });
      }
      child.seen.push(`${req.method} ${url}`);
      json(200, { ok: true });
    });
  });
  const bound = await new Promise<number>((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      resolve(typeof addr === "object" && addr ? addr.port : 0);
    });
  });
  return Object.assign(child, { server, port: bound });
}

function until(check: () => boolean, children: FakeChild[]): Promise<void> {
  return new Promise((resolve) => {
    const look = (): void => {
      if (!check()) return;
      for (const child of children) child.changes.off("change", look);
      resolve();
    };
    for (const child of children) child.changes.on("change", look);
    look();
  });
}

function record(id: string, dir: string, port: number): ProjectRecord {
  return { id, name: id, repoRoot: dir, worktrees: [dir], port, pid: process.pid, lastSeen: new Date().toISOString() };
}

describe("hub hand-over for an update", () => {
  let dir: string;
  let home: string;
  let tokenFile: string;
  let alpha: FakeChild;
  let gone: FakeChild;
  const hubs: HubHandle[] = [];
  const children: FakeChild[] = [];

  async function startTestHub(port = 0): Promise<HubHandle> {
    const hub = await startHub({
      port,
      homeDir: home,
      tokenFile,
      keepAlive: true,
      healthIntervalMs: 60_000,
      ndxCli: null,
      limits: { maxSessions: 4, memoryFloorBytes: 0 },
      freeMemory: () => 8 * 1024 ** 3,
      drainIntervalMs: 50,
      restoreTimeoutMs: 2_000,
      // In-process the hub finds no n-dx binary, so a fake server that went away stays down.
    });
    hubs.push(hub);
    return hub;
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "ndx-hub-update-"));
    home = join(dir, "home");
    tokenFile = join(home, "auth.token");
    alpha = await startFakeChild(join(dir, "alpha"));
    gone = await startFakeChild(join(dir, "gone"));
    children.push(alpha, gone);
    mkdirSync(home, { recursive: true });
    writeFileSync(registryPath(home), JSON.stringify({
      version: 1,
      projects: { alpha: record("alpha", alpha.dir, alpha.port), gone: record("gone", gone.dir, gone.port) },
    }));
  });

  afterEach(async () => {
    while (hubs.length) await hubs.pop()!.close({ stopChildren: false });
    for (const child of children.splice(0)) {
      if (child.server.listening) await new Promise<void>((resolve) => child.server.close(() => resolve()));
    }
    await removeTempDir(dir);
  });

  const token = (): string => readFileSync(tokenFile, "utf-8").trim();

  async function call(hub: HubHandle, method: string, path: string, body?: unknown) {
    const res = await fetch(`http://127.0.0.1:${hub.port}${path}`, {
      method,
      headers: { "Content-Type": "application/json", "X-Ndx-Token": token(), Connection: "close" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }

  const handOver = (hub: HubHandle, holder = "desktop") => call(hub, "POST", "/api/hub/handover", { forUpdate: true, holder });
  const file = (): string => join(home, SESSION_HANDOVER_FILE);

  it("refuses without that holder's hold, or while anything is live, and changes nothing", async () => {
    const hub = await startTestHub();
    // The hub-only server routes are never reachable through the proxy.
    for (const path of ["/api/hench/execute/held/take", "/api/hench/execute/held/restore", "/api/rex/execute/handover/export", "/w/wt/api/rex/execute/handover/restore"]) {
      expect((await call(hub, "POST", `/p/alpha${path}`, {})).status, path).toBe(403);
    }
    expect(alpha.seen).toEqual([]);
    expect(alpha.restoredHeld).toEqual([]);

    expect((await handOver(hub)).status).toBe(409);
    await call(hub, "POST", "/api/hub/hold", { holder: "other-app" });
    const other = await handOver(hub);
    expect(other).toMatchObject({ status: 409, body: { error: "New runs are held by other-app, not desktop" } });
    await call(hub, "DELETE", "/api/hub/hold", { holder: "other-app" });
    await call(hub, "POST", "/api/hub/hold", { holder: "desktop" });

    for (const busy of [{ runs: 1 }, { commands: 1 }, { pausedRuns: 1 }, { mcp: { open: 1, active: 1 } }]) {
      alpha.liveWork = { ...IDLE_WORK, ...busy };
      const refused = await handOver(hub);
      expect(refused.status, JSON.stringify(busy)).toBe(409);
      expect(refused.body.liveWork.quiet).toBe(false);
      expect(existsSync(file())).toBe(false);
      // Not sealed: a request is still forwarded (queued, since held).
      expect((await call(hub, "POST", "/p/alpha/api/hench/execute", { taskId: "t-busy" })).status).toBe(202);
      expect((await call(hub, "POST", "/p/alpha/api/rex/analyze")).status).toBe(200);
    }
  });

  it("seals the hub once granted, and lifts the seal when the hold ends", async () => {
    const hub = await startTestHub();
    await call(hub, "POST", "/api/hub/hold", { holder: "desktop", ttlMs: 1_500 });
    expect((await handOver(hub)).status).toBe(200);

    expect((await call(hub, "POST", "/p/alpha/api/hench/execute", { taskId: "late" })).status).toBe(503);
    expect((await call(hub, "POST", "/p/alpha/api/rex/analyze")).status).toBe(503);
    expect((await call(hub, "POST", "/p/alpha/mcp/rex", { jsonrpc: "2.0", id: 1, method: "initialize" })).status).toBe(503);
    expect(alpha.seen).toEqual([]);
    // Reads still pass.
    expect((await call(hub, "GET", "/p/alpha/api/status")).status).toBe(200);

    // Its command failed to stop it; the hold expires and the hub is back to normal.
    await vi.waitFor(async () => expect((await call(hub, "GET", "/api/hub/live-work")).body.held).toBe(false), { timeout: 20_000, interval: 100 });
    expect((await call(hub, "POST", "/p/alpha/api/rex/analyze")).status).toBe(200);
    expect(alpha.seen).toEqual(["POST /api/rex/analyze"]);
  });

  it("hands the queue, held loops and paused epic runs to the next hub, which runs them in order", async () => {
    const old = await startTestHub();
    const port = old.port;
    await call(old, "POST", "/api/hub/hold", { holder: "desktop" });
    // Queued while held, in this order, one of them for a project that will not come back.
    expect((await call(old, "POST", "/p/alpha/api/hench/execute", { taskId: "queued-1", options: { contextNotes: "notes" } })).status).toBe(202);
    expect((await call(old, "POST", "/p/gone/api/hench/execute", { taskId: "orphan" })).status).toBe(202);
    expect((await call(old, "POST", "/p/alpha/api/hench/execute", { taskId: "queued-2" })).status).toBe(202);
    // A loop stopped for the hold just now: the hand-over sweeps it in first.
    alpha.held.push({ workspace: null, taskId: "loop-1", options: { model: "m" }, mode: "iterations", iterations: 3 });
    alpha.pausedEpics.push({ workspace: "wt", state: { status: "paused", currentEpicIndex: 1, epics: [] } });

    const granted = await handOver(old);
    expect(granted).toMatchObject({ status: 200, body: { queued: 4, epicRuns: 1 } });
    const written = readFileSync(file(), "utf-8");
    expect(written).toContain("notes");

    await old.close({ stopChildren: false });
    hubs.splice(hubs.indexOf(old), 1);
    await new Promise<void>((resolve) => gone.server.close(() => resolve()));

    const next = await startTestHub(port);
    expect(existsSync(file())).toBe(false);
    await until(() => alpha.executed.length === 3, [alpha]);

    // The held loop resumes first, unpinned, with what it had left; then the queue in order.
    expect(alpha.executed.map((b) => b.taskId)).toEqual(["loop-1", "queued-1", "queued-2"]);
    expect(alpha.executed[0]).toMatchObject({ resume: true, mode: "iterations", iterations: 3, options: { model: "m" } });
    expect(alpha.executed[1]).toMatchObject({ options: { contextNotes: "notes" } });
    // Its server was given the held run back before the replay, and the epic run for its workspace.
    expect(alpha.restoredHeld).toEqual([{ held: [{ workspace: null, taskId: "loop-1", options: { model: "m" }, mode: "iterations", iterations: 3 }] }]);
    expect(alpha.restoredEpics).toEqual([{ workspace: "wt", body: { state: { status: "paused", currentEpicIndex: 1, epics: [] } } }]);

    // The project that did not come back is reported, not lost.
    const queue = (await call(next, "GET", "/api/hub/queue")).body;
    expect(queue.entries).toEqual([]);
    expect(queue.dropped).toHaveLength(1);
    expect(queue.dropped[0]).toMatchObject({ projectId: "gone", taskId: "orphan", status: null });
    expect(queue.dropped[0].error).toMatch(/did not come back after the hub restarted/);
  });
});

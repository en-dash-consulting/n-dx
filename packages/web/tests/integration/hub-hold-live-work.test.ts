/**
 * The hold on new runs and the hub's live-work answer, through a real hub.
 *
 * - While a hold is in force, an execute request queues with reason "held"
 *   and nothing reaches a project server; releasing it, or letting it expire,
 *   starts the queue at once.
 * - One holder at a time: another gets 409 naming the first.
 * - `GET /api/hub/live-work` sums every project server's `/api/live-work`, is
 *   quiet only when nothing is live and every server could be read, and
 *   counts a run the gate admitted whose server has not answered yet.
 * - Only the per-user token can hold, release or read live work.
 *
 * The project servers are fake: small HTTP servers answering what the hub
 * asks of them, as tests/integration/hub-admission.test.ts does.
 *
 * @see packages/web/src/hub/admission.ts — AdmissionGate.takeHold
 * @see packages/web/src/hub/live-work.ts
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { readUpdateHold } from "@n-dx/llm-client";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { registryPath, startHub } from "../../src/hub/index.js";
import type { HubHandle, ProjectRecord } from "../../src/hub/index.js";
import { removeTempDir } from "../helpers/temp-dir.js";

interface FakeChild {
  server: Server;
  port: number;
  dir: string;
  running: Set<string>;
  received: string[];
  /** What `GET /api/live-work` answers; null answers 500. */
  liveWork: Record<string, unknown> | null;
  /** When set, an execute is held unanswered until this is called. */
  holdExecute: boolean;
  release: Array<() => void>;
  /** Emits "change" whenever an execute arrives or is answered. */
  changes: EventEmitter;
  /** Every execute body answered, in order. */
  bodies: Array<Record<string, unknown>>;
  /**
   * What the next `POST /api/hench/execute/held/take` hands over (then emptied),
   * as a server that predates `heldId` and `held/ack` does: the hub still queues
   * it. The acknowledged protocol is covered in hub-update-handover.test.ts.
   */
  held: Array<Record<string, unknown>>;
  /** Answer a resume 410, as a server does once its held run was stopped. */
  stoppedResume: boolean;
  /** The process id `held/take` and a 410 name; null answers as a server that predates it. */
  instance: string | null;
  /** The held runs `held/take` says it still records; null answers as a server that predates the list. */
  holding: Array<{ workspace: string | null; taskId: string }> | null;
  /** Answer `held/take` 500, as a server the hub cannot read. */
  takeBroken: boolean;
}

const IDLE_WORK = {
  mcpSessions: { rex: 0, sourcevision: 0 },
  mcp: { open: 0, active: 0 },
  sidecarTurns: { worktree: 0, hub: 0 },
  runs: 0,
  commands: 0,
};

async function startFakeChild(dir: string): Promise<FakeChild> {
  const child: Omit<FakeChild, "server" | "port"> = {
    dir,
    running: new Set(),
    received: [],
    liveWork: { ...IDLE_WORK },
    holdExecute: false,
    release: [],
    changes: new EventEmitter(),
    bodies: [],
    held: [],
    stoppedResume: false,
    instance: null,
    holding: null,
    takeBroken: false,
  };
  const server = createServer((req, res) => {
    const url = (req.url || "/").split("?")[0];
    const json = (status: number, body: unknown): void => {
      const text = JSON.stringify(body);
      res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) });
      res.end(text);
    };
    if (url === "/api/status") return json(200, { projectDir: dir, hench: { activeRuns: child.running.size } });
    if (url === "/api/hench/execute/status") {
      return json(200, { executions: [...child.running].map((taskId) => ({ taskId, status: "running" })) });
    }
    if (url === "/api/live-work") {
      if (!child.liveWork) return json(500, { error: "broken" });
      // A run is counted once the server has it — as a real one counts its reservation.
      return json(200, { ...child.liveWork, runs: (child.liveWork.runs as number) + child.running.size });
    }
    if (url === "/api/hench/execute/check" && req.method === "POST") {
      req.resume();
      req.on("end", () => json(200, { ok: true }));
      return;
    }
    if (url === "/api/hench/execute/held/take" && req.method === "POST") {
      req.resume();
      req.on("end", () => {
        if (child.takeBroken) json(500, { error: "broken" });
        else {
          json(200, {
            held: child.held.splice(0),
            ...(child.instance ? { instance: child.instance } : {}),
            ...(child.holding ? { holding: child.holding } : {}),
          });
        }
        child.changes.emit("change");
      });
      return;
    }
    if (url === "/api/hench/execute" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        const parsed = JSON.parse(body || "{}") as Record<string, unknown>;
        const taskId = typeof parsed.taskId === "string" ? parsed.taskId : "";
        if (parsed.resume === true && child.stoppedResume) {
          json(410, { error: "stopped", ...(child.instance ? { instance: child.instance } : {}) });
          child.changes.emit("change");
          return;
        }
        const answer = (): void => {
          child.bodies.push(parsed);
          child.received.push(taskId);
          child.running.add(taskId);
          json(200, { taskId });
          child.changes.emit("change");
        };
        if (child.holdExecute) {
          child.release.push(answer);
          child.changes.emit("change");
        } else {
          answer();
        }
      });
      return;
    }
    json(404, { error: "not found" });
  });
  const port = await new Promise<number>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve(typeof addr === "object" && addr ? addr.port : 0);
    });
  });
  // The same object the handler reads, so a test's changes reach it.
  return Object.assign(child, { server, port });
}

function record(id: string, dir: string, port: number): ProjectRecord {
  return { id, name: id, repoRoot: dir, worktrees: [dir], port, pid: process.pid, lastSeen: new Date().toISOString() };
}

/** Resolves once `check` holds, re-checked on each change the child reports. No deadline: the test's own timeout bounds it. */
function until(child: FakeChild, check: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const look = (): void => {
      if (!check()) return;
      child.changes.off("change", look);
      resolve();
    };
    child.changes.on("change", look);
    look();
  });
}

describe("hub hold and live work", () => {
  let dir: string;
  let home: string;
  let tokenFile: string;
  let alpha: FakeChild;
  let beta: FakeChild;
  let hub: HubHandle | null = null;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "ndx-hub-hold-"));
    home = join(dir, "home");
    tokenFile = join(home, "auth.token");
    alpha = await startFakeChild(join(dir, "alpha"));
    beta = await startFakeChild(join(dir, "beta"));
    mkdirSync(home, { recursive: true });
    // Left by an earlier hub: a new one holds nothing, whatever the file says.
    writeFileSync(join(home, "update-hold.json"), JSON.stringify({
      holder: "desktop", reason: "", since: "", expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }));
    writeFileSync(registryPath(home), JSON.stringify({
      version: 1,
      projects: { alpha: record("alpha", alpha.dir, alpha.port), beta: record("beta", beta.dir, beta.port) },
    }));
    hub = await startHub({
      port: 0,
      homeDir: home,
      tokenFile,
      keepAlive: true,
      healthIntervalMs: 60_000,
      ndxCli: null,
      limits: { maxSessions: 4, memoryFloorBytes: 0 },
      freeMemory: () => 8 * 1024 ** 3,
      drainIntervalMs: 50,
    });
  });

  afterEach(async () => {
    await hub?.close({ stopChildren: false });
    hub = null;
    for (const child of [alpha, beta]) {
      for (const answer of child.release.splice(0)) answer();
      await new Promise<void>((resolve) => child.server.close(() => resolve()));
    }
    await removeTempDir(dir);
  });

  const token = (): string => readFileSync(tokenFile, "utf-8").trim();

  async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = { "X-Ndx-Token": token() }) {
    const res = await fetch(`http://127.0.0.1:${hub!.port}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }

  const execute = (project: string, taskId: string) => call("POST", `/p/${project}/api/hench/execute`, { taskId });

  it("queues every run while held, and starts the queue at once when released", async () => {
    const held = await call("POST", "/api/hub/hold", { holder: "desktop", reason: "update", ttlMs: 60_000 });
    expect(held.status).toBe(200);
    expect(held.body).toMatchObject({ renewed: false, hold: { holder: "desktop", reason: "update" } });

    const queued = await execute("alpha", "task-1");
    expect(queued.status).toBe(202);
    expect(queued.body).toMatchObject({ queued: true, reason: "held" });
    expect(alpha.received).toEqual([]);

    // The queue strip says paused for an update, with the run still waiting.
    // (That a drain releases nothing while held is pinned in the gate's unit test.)
    const queue = (await call("GET", "/api/hub/queue")).body;
    expect(queue).toMatchObject({ held: true, memoryPaused: false });
    expect(queue.entries).toHaveLength(1);

    expect((await call("DELETE", "/api/hub/hold", { holder: "desktop" })).body).toEqual({ released: true });
    await until(alpha, () => alpha.received.length === 1);
    expect((await call("GET", "/api/hub/queue")).body).toMatchObject({ held: false });
  });

  it("starts the queue when an unrenewed hold expires", async () => {
    await call("POST", "/api/hub/hold", { holder: "desktop", ttlMs: 1_000 });
    expect((await execute("alpha", "task-1")).status).toBe(202);
    expect(alpha.received).toEqual([]);
    // Nobody releases it: only the expiry can start the run.
    await until(alpha, () => alpha.received.length === 1);
  });

  it("holds for one holder at a time, and names it to another", async () => {
    await call("POST", "/api/hub/hold", { holder: "desktop" });
    const other = await call("POST", "/api/hub/hold", { holder: "other-app" });
    expect(other.status).toBe(409);
    expect(other.body.error).toContain("desktop");
    expect(other.body.hold).toMatchObject({ holder: "desktop" });
    expect((await call("DELETE", "/api/hub/hold", { holder: "other-app" })).status).toBe(409);

    const renewed = await call("POST", "/api/hub/hold", { holder: "desktop", ttlMs: 10 * 60_000 });
    expect(renewed.body.renewed).toBe(true);
    // Bounded to five minutes, however long was asked for.
    expect(Date.parse(renewed.body.hold.expiresAt) - Date.now()).toBeLessThanOrEqual(5 * 60_000);

    expect((await call("POST", "/api/hub/hold", {})).status).toBe(400);
    expect((await call("POST", "/api/hub/hold", { holder: "desktop", ttlMs: "soon" })).status).toBe(400);
  });

  it("answers quiet only when nothing is live and every server could be read", async () => {
    const quiet = await call("GET", "/api/hub/live-work");
    expect(quiet.status).toBe(200);
    expect(quiet.body).toEqual({
      quiet: true,
      held: false,
      holder: null,
      runs: 0,
      pausedRuns: 0,
      forwarding: 0,
      commands: 0,
      mcpSessions: { open: 0, active: 0 },
      sidecarTurns: 0,
      unchecked: [],
    });

    alpha.liveWork = { ...IDLE_WORK, mcp: { open: 2, active: 0 } };
    expect((await call("GET", "/api/hub/live-work")).body).toMatchObject({ quiet: true, mcpSessions: { open: 2, active: 0 } });

    beta.liveWork = { ...IDLE_WORK, commands: 1, sidecarTurns: { worktree: 0, hub: 1 }, mcp: { open: 1, active: 1 } };
    expect((await call("GET", "/api/hub/live-work")).body)
      .toMatchObject({ quiet: false, commands: 1, sidecarTurns: 1, mcpSessions: { open: 3, active: 1 } });

    beta.liveWork = null;
    expect((await call("GET", "/api/hub/live-work")).body).toMatchObject({ quiet: false, unchecked: ["beta"] });
  });

  it("counts a run admitted just before the hold until its server has it", async () => {
    alpha.holdExecute = true;
    const pending = execute("alpha", "task-1");
    await until(alpha, () => alpha.release.length === 1);

    // The hold lands while the admitted request is still being answered.
    await call("POST", "/api/hub/hold", { holder: "desktop" });
    expect((await call("GET", "/api/hub/live-work")).body).toMatchObject({ quiet: false, held: true, runs: 1 });

    // The server answers: now it is the server's count that holds quiet back.
    alpha.release.shift()!();
    expect((await pending).status).toBe(200);
    expect((await call("GET", "/api/hub/live-work")).body).toMatchObject({ quiet: false, runs: 1 });

    alpha.running.clear();
    expect((await call("GET", "/api/hub/live-work")).body).toMatchObject({ quiet: true, held: true, runs: 0 });
  });

  it("keeps the hold file while held, and removes a stale one at start", async () => {
    const holdFile = join(home, "update-hold.json");
    expect(existsSync(holdFile)).toBe(false);

    await call("POST", "/api/hub/hold", { holder: "desktop", reason: "update", ttlMs: 60_000 });
    const hold = readUpdateHold(holdFile);
    expect(hold).toMatchObject({ holder: "desktop", reason: "update" });
    if (process.platform !== "win32") expect(statSync(holdFile).mode & 0o777).toBe(0o600);

    // A renewal moves the expiry in the file too.
    await call("POST", "/api/hub/hold", { holder: "desktop", ttlMs: 120_000 });
    expect(Date.parse(readUpdateHold(holdFile)!.expiresAt)).toBeGreaterThan(Date.parse(hold!.expiresAt));

    await call("DELETE", "/api/hub/hold", { holder: "desktop" });
    expect(existsSync(holdFile)).toBe(false);
  });

  it("leaves the running hub's hold file when a second hub on its home and port fails to bind", async () => {
    // Second review of #1206, finding 3.
    const holdFile = join(home, "update-hold.json");
    await call("POST", "/api/hub/hold", { holder: "desktop", reason: "update", ttlMs: 60_000 });
    expect(existsSync(holdFile)).toBe(true);

    await expect(startHub({
      port: hub!.port,
      homeDir: home,
      tokenFile,
      keepAlive: true,
      healthIntervalMs: 60_000,
      ndxCli: null,
      limits: { maxSessions: 4, memoryFloorBytes: 0 },
      freeMemory: () => 8 * 1024 ** 3,
    })).rejects.toMatchObject({ code: "EADDRINUSE" });
    expect(readUpdateHold(holdFile)).toMatchObject({ holder: "desktop", reason: "update" });
  });

  it("puts a run held for the update back at the head of the queue, and resumes it on release", async () => {
    await call("POST", "/api/hub/hold", { holder: "desktop", ttlMs: 60_000 });
    expect((await execute("alpha", "task-later")).body).toMatchObject({ queued: true, reason: "held" });

    alpha.held.push({ taskId: "task-1", workspace: null, mode: "iterations", iterations: 2, options: { model: "m" } });
    let entries: Array<Record<string, unknown>> = [];
    await vi.waitFor(async () => {
      entries = (await call("GET", "/api/hub/queue")).body.entries;
      expect(entries).toHaveLength(2);
    }, { timeout: 20_000 });
    expect(entries.map((e) => e.taskId)).toEqual(["task-1", "task-later"]);
    expect(entries[0]).toMatchObject({ resume: true, mode: "iterations", iterations: 2 });

    await call("DELETE", "/api/hub/hold", { holder: "desktop" });
    await until(alpha, () => alpha.received.length === 2);
    expect(alpha.received).toEqual(["task-1", "task-later"]);
    expect(alpha.bodies[0]).toEqual({ taskId: "task-1", options: { model: "m" }, mode: "iterations", iterations: 2, resume: true });
  });

  it("forgets a held run its server says was stopped, without reporting it dropped", async () => {
    await call("POST", "/api/hub/hold", { holder: "desktop", ttlMs: 60_000 });
    alpha.stoppedResume = true;
    alpha.held.push({ taskId: "task-1", workspace: null, mode: "loop" });
    await vi.waitFor(async () => expect((await call("GET", "/api/hub/queue")).body.entries).toHaveLength(1), { timeout: 20_000 });
    await call("DELETE", "/api/hub/hold", { holder: "desktop" });
    let queue = (await call("GET", "/api/hub/queue")).body;
    await vi.waitFor(async () => {
      queue = (await call("GET", "/api/hub/queue")).body;
      expect(queue.entries).toEqual([]);
    }, { timeout: 20_000 });
    expect(queue.dropped).toEqual([]);
    expect(alpha.received).toEqual([]);
  });

  // Third review of #1206, finding 4: a respawned server holds nothing, which is not the operator's Stop.
  const paused = { taskId: "task-1", workspace: null, mode: "loop" };
  const pausedRef = [{ workspace: null, taskId: "task-1" }];

  async function queueHeldFrom(instance: string): Promise<void> {
    await call("POST", "/api/hub/hold", { holder: "desktop", ttlMs: 60_000 });
    alpha.instance = instance;
    alpha.held.push({ ...paused });
    alpha.holding = pausedRef;
    await vi.waitFor(async () => expect((await call("GET", "/api/hub/queue")).body.entries).toHaveLength(1), { timeout: 20_000 });
  }

  it("keeps a queued resume as dropped, with why, when its server restarted and lost it", async () => {
    await queueHeldFrom("first");
    alpha.instance = "second";
    alpha.holding = [];
    let queue: Record<string, unknown[]> = {};
    await vi.waitFor(async () => {
      queue = (await call("GET", "/api/hub/queue")).body;
      expect(queue.entries).toEqual([]);
    }, { timeout: 20_000 });
    expect(queue.dropped).toEqual([expect.objectContaining({ taskId: "task-1", error: expect.stringContaining("restarted") })]);
  });

  it("still forgets a queued resume the same server stopped", async () => {
    await queueHeldFrom("first");
    alpha.holding = [];
    let queue: Record<string, unknown[]> = {};
    await vi.waitFor(async () => {
      queue = (await call("GET", "/api/hub/queue")).body;
      expect(queue.entries).toEqual([]);
    }, { timeout: 20_000 });
    expect(queue.dropped).toEqual([]);
  });

  it("keeps a replay a restarted server refuses 410 as dropped, with why", async () => {
    await queueHeldFrom("first");
    // Restarted, and unreadable to the sweep: only the replay's answer shows it.
    alpha.takeBroken = true;
    alpha.instance = "second";
    alpha.stoppedResume = true;
    await call("DELETE", "/api/hub/hold", { holder: "desktop" });
    let queue: Record<string, unknown[]> = {};
    await vi.waitFor(async () => {
      queue = (await call("GET", "/api/hub/queue")).body;
      expect(queue.dropped).toHaveLength(1);
    }, { timeout: 20_000 });
    expect(queue.entries).toEqual([]);
    expect(queue.dropped[0]).toMatchObject({ taskId: "task-1", status: 410, error: expect.stringContaining("restarted") });
  });

  it("strips resume from a client's execute, started or queued: only the hub's own replay resumes", async () => {
    expect((await call("POST", "/p/alpha/api/hench/execute", { taskId: "task-1", resume: true })).status).toBe(200);
    expect(alpha.bodies[0]).toEqual({ taskId: "task-1" });

    await call("POST", "/api/hub/hold", { holder: "desktop", ttlMs: 60_000 });
    expect((await call("POST", "/p/alpha/api/hench/execute", { taskId: "task-2", resume: true })).status).toBe(202);
    expect((await call("GET", "/api/hub/queue")).body.entries[0].resume).toBeUndefined();
    await call("DELETE", "/api/hub/hold", { holder: "desktop" });
    await until(alpha, () => alpha.bodies.length === 2);
    expect(alpha.bodies[1]).toEqual({ taskId: "task-2" });
  });

  it("lets only the per-user token hold, release or read live work", async () => {
    const { nonce } = (await call("POST", "/api/auth/nonce")).body;
    const { credential } = (await call("POST", "/api/auth/session", undefined, { "X-Ndx-Nonce": nonce })).body;
    const asSession = { Authorization: `Bearer ${credential}` };

    expect((await call("POST", "/api/hub/hold", { holder: "x" }, asSession)).status).toBe(403);
    expect((await call("DELETE", "/api/hub/hold", { holder: "x" }, asSession)).status).toBe(403);
    expect((await call("GET", "/api/hub/live-work", undefined, asSession)).status).toBe(403);

    // No credential at all: the guard refuses it before the route is reached.
    expect((await call("POST", "/api/hub/hold", { holder: "x" }, {})).status).toBe(401);
    expect((await call("GET", "/api/hub/live-work", undefined, {})).status).toBe(401);

    // Never through a project prefix either.
    expect((await call("POST", "/p/alpha/api/hub/hold", { holder: "x" })).status).not.toBe(200);
    expect((await call("GET", "/api/hub/queue")).body).toMatchObject({ held: false });
  });
});

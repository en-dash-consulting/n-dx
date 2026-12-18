import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { hostname, tmpdir } from "node:os";
import type { Server } from "node:http";
import type { ServerContext } from "../../../src/server/types.js";
import { handleHenchRoute, resetHenchRouteStateForTests, shutdownActiveExecutions } from "../../../src/server/routes-hench.js";
import {
  startRouteTestServer,
  closeRouteTestServer,
  removeTestDir,
} from "../../helpers/server-route-test-support.js";

/** Minimal PRD document for testing. */
function makePRD(items: Array<Record<string, unknown>> = []): Record<string, unknown> {
  return {
    schema: "rex/v1",
    title: "Test PRD",
    items,
  };
}

/** Start a test server that routes through handleHenchRoute. */
function startTestServer(
  ctx: ServerContext,
  broadcast?: (data: unknown) => void,
): Promise<{ server: Server; port: number }> {
  return startRouteTestServer((req, res) => Promise.resolve(handleHenchRoute(req, res, ctx, broadcast)));
}

describe("POST /api/hench/execute", () => {
  let tmpDir: string;
  let rexDir: string;
  let henchDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    resetHenchRouteStateForTests();
    tmpDir = await mkdtemp(join(tmpdir(), "hench-execute-api-"));
    rexDir = join(tmpDir, ".rex");
    henchDir = join(tmpDir, ".hench");
    await mkdir(rexDir, { recursive: true });
    await mkdir(henchDir, { recursive: true });
    await mkdir(join(henchDir, "runs"), { recursive: true });

    ctx = {
      projectDir: tmpDir,
      svDir: join(tmpDir, ".sourcevision"),
      rexDir,
      dev: false,
    };

    const result = await startTestServer(ctx);
    server = result.server;
    port = result.port;
  });

  afterEach(async () => {
    // Await the close before removing the directory: on Windows the still-open
    // server handle is what makes the removal fail, so the order matters.
    await closeRouteTestServer(server);
    // Terminate any spawned hench processes before removing tmpDir.
    // On Windows, an active child process holds a CWD lock causing EBUSY.
    await shutdownActiveExecutions(500).catch(() => {});
    await removeTestDir(tmpDir);
  });

  it("rejects request without taskId", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);

    const body = await res.json();
    expect(body.error).toContain("taskId is required");
  });

  it("rejects invalid JSON", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "not-json",
    });
    expect(res.status).toBe(400);

    const body = await res.json();
    expect(body.error).toContain("Invalid JSON");
  });

  it.each([null, false, 0, "", true, "task", []].map((body) => ({ body })))("rejects non-object execute bodies: $body", async ({ body }) => {
    for (const endpoint of ["execute", "execute/check"]) {
      const res = await fetch(`http://127.0.0.1:${port}/api/hench/${endpoint}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body), signal: AbortSignal.timeout(1_000),
      });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Request body must be a JSON object");
    }
  });

  it("returns 404 when PRD not found", async () => {
    // No PRD file exists
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: "nonexistent" }),
    });
    expect(res.status).toBe(404);

    const body = await res.json();
    expect(body.error).toContain("PRD not found");
  });

  it("returns 404 when task not found in PRD", async () => {
    await writeFile(
      join(rexDir, "prd.json"),
      JSON.stringify(makePRD([
        { id: "task-1", title: "Task One", status: "pending", level: "task" },
      ]), null, 2),
    );

    const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: "nonexistent-id" }),
    });
    expect(res.status).toBe(404);

    const body = await res.json();
    expect(body.error).toContain("not found in PRD");
  });

  it("returns 409 naming the worktree when another worktree holds the task", async () => {
    await writeFile(
      join(rexDir, "prd.json"),
      JSON.stringify(makePRD([
        { id: "task-1", title: "Shared Task", status: "pending", level: "task" },
      ]), null, 2),
    );
    // The claims store lives in the git common dir, so the project must be a
    // repository; a claim from a live process in a different worktree.
    execFileSync("git", ["init", "--quiet"], { cwd: tmpDir, stdio: "ignore" });
    const holder: ChildProcess = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
    try {
      await mkdir(join(tmpDir, ".git", "ndx"), { recursive: true });
      await writeFile(join(tmpDir, ".git", "ndx", "claims.json"), JSON.stringify({
        version: 1,
        claims: {
          "task-1": {
            taskId: "task-1",
            worktreeRoot: "/somewhere/else/feature-x",
            pid: holder.pid,
            host: "test",
            claimedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        },
      }));

      const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId: "task-1" }),
      });
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.error).toContain("another worktree");
      expect(body.error).toContain("/somewhere/else/feature-x");
      expect(body.claimedBy).toMatchObject({ worktreeRoot: "/somewhere/else/feature-x", pid: holder.pid });
      // Nothing was spawned.
      const status = await fetch(`http://127.0.0.1:${port}/api/hench/execute/status`);
      expect(await status.json()).toEqual(expect.not.objectContaining({ "task-1": expect.anything() }));
    } finally {
      holder.kill();
    }
  });

  it("returns 409 for a held claim naming the hold, not a running worktree", async () => {
    // A hold left by a finished run whose work is still uncommitted: the pid
    // is dead on purpose, and the claim is live because it carries a reason.
    // "Is being worked on" would send the operator looking for a process that
    // ended hours ago — the answer names the hold and how to free it.
    await writeFile(
      join(rexDir, "prd.json"),
      JSON.stringify(makePRD([
        { id: "task-1", title: "Shared Task", status: "pending", level: "task" },
      ]), null, 2),
    );
    execFileSync("git", ["init", "--quiet"], { cwd: tmpDir, stdio: "ignore" });
    await mkdir(join(tmpDir, ".git", "ndx"), { recursive: true });
    await writeFile(join(tmpDir, ".git", "ndx", "claims.json"), JSON.stringify({
      version: 1,
      claims: {
        "task-1": {
          taskId: "task-1",
          worktreeRoot: "/somewhere/else/feature-x",
          pid: 2 ** 22 + 4243,
          host: "test",
          claimedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          reason: "uncommitted-work",
        },
      },
    }));
    // The release guidance must carry the project's configured CLI name, not
    // a hard-coded `ndx` — configured projects install under cli.name.
    await writeFile(join(tmpDir, ".n-dx.json"), JSON.stringify({ cli: { name: "myapp" } }));

    const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: "task-1" }),
    });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toContain("held");
    expect(body.error).toContain("uncommitted");
    expect(body.error).toContain("myapp claim release task-1");
    expect(body.error).not.toContain("is being worked on");
    expect(body.claimedBy).toMatchObject({
      worktreeRoot: "/somewhere/else/feature-x",
      reason: "uncommitted-work",
    });
  });

  it("returns 409 even when the holder's pid is this process — the dashboard's own case", async () => {
    // The claim the dashboard writes carries the *server's* pid, because one
    // server process runs a rex MCP server per workspace. So the holder pid
    // and the asking pid are equal here on purpose: no spawned child, which is
    // what the test above uses to obtain a distinct pid and what let a
    // pid-based ownership check pass while this case was broken.
    await writeFile(
      join(rexDir, "prd.json"),
      JSON.stringify(makePRD([
        { id: "task-1", title: "Shared Task", status: "pending", level: "task" },
      ]), null, 2),
    );
    execFileSync("git", ["init", "--quiet"], { cwd: tmpDir, stdio: "ignore" });
    await mkdir(join(tmpDir, ".git", "ndx"), { recursive: true });
    await writeFile(join(tmpDir, ".git", "ndx", "claims.json"), JSON.stringify({
      version: 1,
      claims: {
        "task-1": {
          taskId: "task-1",
          worktreeRoot: "/somewhere/else/feature-x",
          pid: process.pid,
          host: "test",
          claimedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
      },
    }));

    const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: "task-1" }),
    });
    expect(res.status, "a shared pid must not read as the same holder").toBe(409);
    expect((await res.json()).claimedBy).toMatchObject({ worktreeRoot: "/somewhere/else/feature-x" });
  });

  it("rejects completed task with 409", async () => {
    await writeFile(
      join(rexDir, "prd.json"),
      JSON.stringify(makePRD([
        { id: "task-1", title: "Done Task", status: "completed", level: "task" },
      ]), null, 2),
    );

    const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: "task-1" }),
    });
    expect(res.status).toBe(409);

    const body = await res.json();
    expect(body.error).toContain("completed");
    expect(body.error).toContain("cannot be executed");
  });

  it("rejects an in_progress task a live run still holds with 409 naming the run", async () => {
    await writeFile(
      join(rexDir, "prd.json"),
      JSON.stringify(makePRD([
        { id: "task-1", title: "Active Task", status: "in_progress", level: "task" },
      ]), null, 2),
    );
    // A run recorded by this (live) process, reporting now: not resumable.
    await writeFile(join(henchDir, "runs", "run-live.json"), JSON.stringify({
      id: "run-live",
      taskId: "task-1",
      taskTitle: "Active Task",
      status: "running",
      startedAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
      pid: process.pid,
      host: hostname(),
    }));

    const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: "task-1" }),
    });
    expect(res.status).toBe(409);

    const body = await res.json();
    expect(body.error).toContain("run-live");
    expect(body.run).toMatchObject({ runId: "run-live", liveness: "live" });
  });

  it("rejects a blocked task with 409 naming its blockers", async () => {
    await writeFile(
      join(rexDir, "prd.json"),
      JSON.stringify(makePRD([
        { id: "task-a", title: "Schema first", status: "pending", level: "task" },
        { id: "task-blocked", title: "Blocked Task", status: "blocked", level: "task", blockedBy: ["task-a", "gone"] },
      ]), null, 2),
    );

    const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: "task-blocked" }),
    });
    expect(res.status).toBe(409);

    const body = await res.json();
    expect(body.error).toContain('"Schema first" (task-a, pending)');
    expect(body.blockedBy).toEqual([
      { id: "task-a", title: "Schema first", status: "pending" },
      { id: "gone", title: "gone", status: "missing" },
    ]);
  });

  it("accepts deferred task and returns 202", async () => {
    // Deferred tasks are executable: the route passes --reset-deferred to hench
    // so the task is reset to pending before the run starts.
    await writeFile(
      join(rexDir, "prd.json"),
      JSON.stringify(makePRD([
        { id: "task-1", title: "Deferred Task", status: "deferred", level: "task" },
      ]), null, 2),
    );

    const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: "task-1" }),
    });
    expect(res.status).toBe(202);

    const body = await res.json();
    expect(body.taskId).toBe("task-1");
    expect(body.status).toBe("started");
  });

  it("finds nested tasks in PRD tree", async () => {
    await writeFile(
      join(rexDir, "prd.json"),
      JSON.stringify(makePRD([
        {
          id: "epic-1",
          title: "Epic",
          status: "pending",
          level: "epic",
          children: [
            {
              id: "feature-1",
              title: "Feature",
              status: "pending",
              level: "feature",
              children: [
                { id: "task-deep", title: "Deep Task", status: "completed", level: "task" },
              ],
            },
          ],
        },
      ]), null, 2),
    );

    // Task should be found but rejected because it's completed
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: "task-deep" }),
    });
    expect(res.status).toBe(409);

    const body = await res.json();
    expect(body.error).toContain("completed");
  });

  it("accepts pending task and returns 202", async () => {
    // This test will attempt to spawn hench which won't exist in the test env,
    // but the endpoint should still return 202 because spawning is async.
    await writeFile(
      join(rexDir, "prd.json"),
      JSON.stringify(makePRD([
        { id: "task-1", title: "Pending Task", status: "pending", level: "task" },
      ]), null, 2),
    );

    const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: "task-1" }),
    });
    expect(res.status).toBe(202);

    const body = await res.json();
    expect(body.runId).toBeDefined();
    expect(body.taskId).toBe("task-1");
    expect(body.taskTitle).toBe("Pending Task");
    expect(body.status).toBe("started");
  });

  describe("POST /api/hench/execute/check", () => {
    const check = async (body: unknown) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute/check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(200);
      return res.json();
    };
    const executions = async () =>
      (await (await fetch(`http://127.0.0.1:${port}/api/hench/execute/status`)).json()).executions;

    it("answers the refusal execute would give, with its status, without starting anything", async () => {
      await writeFile(
        join(rexDir, "prd.json"),
        JSON.stringify(makePRD([
          { id: "task-a", title: "Schema first", status: "pending", level: "task" },
          { id: "task-blocked", title: "Blocked Task", status: "blocked", level: "task", blockedBy: ["task-a"] },
        ]), null, 2),
      );

      const verdict = await check({ taskId: "task-blocked" });
      expect(verdict).toMatchObject({ ok: false, status: 409, taskId: "task-blocked" });
      expect(verdict.error).toContain('"Schema first" (task-a, pending)');
      expect(verdict.blockedBy).toEqual([{ id: "task-a", title: "Schema first", status: "pending" }]);

      expect(await check({ taskId: "task-a", options: { bogus: true } }))
        .toMatchObject({ ok: false, status: 400, key: "bogus" });
      expect(await check({})).toEqual({ ok: false, status: 400, error: "taskId is required" });
    });

    it("says ok for a runnable task and leaves it unstarted", async () => {
      await writeFile(
        join(rexDir, "prd.json"),
        JSON.stringify(makePRD([{ id: "task-1", title: "Pending Task", status: "pending", level: "task" }]), null, 2),
      );
      expect(await check({ taskId: "task-1", options: { fresh: true } })).toEqual({ ok: true });
      expect(await executions()).toEqual([]);
    });
  });
});

describe("GET /api/hench/execute/status", () => {
  let tmpDir: string;
  let rexDir: string;
  let henchDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    resetHenchRouteStateForTests();
    tmpDir = await mkdtemp(join(tmpdir(), "hench-exec-status-"));
    rexDir = join(tmpDir, ".rex");
    henchDir = join(tmpDir, ".hench");
    await mkdir(rexDir, { recursive: true });
    await mkdir(henchDir, { recursive: true });
    await mkdir(join(henchDir, "runs"), { recursive: true });

    ctx = {
      projectDir: tmpDir,
      svDir: join(tmpDir, ".sourcevision"),
      rexDir,
      dev: false,
    };

    const result = await startTestServer(ctx);
    server = result.server;
    port = result.port;
  });

  afterEach(async () => {
    // Await the close before removing the directory: on Windows the still-open
    // server handle is what makes the removal fail, so the order matters.
    await closeRouteTestServer(server);
    await removeTestDir(tmpDir);
  });

  it("returns null execution for unknown task", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute/status/unknown-task`);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.execution).toBeNull();
  });

  it("returns 200 for status list endpoint", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute/status`);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(Array.isArray(body.executions)).toBe(true);
  });
});

describe("broadcast on execute", () => {
  let tmpDir: string;
  let rexDir: string;
  let henchDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;
  let broadcastMessages: unknown[];
  let broadcastFn: (data: unknown) => void;

  beforeEach(async () => {
    resetHenchRouteStateForTests();
    tmpDir = await mkdtemp(join(tmpdir(), "hench-exec-broadcast-"));
    rexDir = join(tmpDir, ".rex");
    henchDir = join(tmpDir, ".hench");
    await mkdir(rexDir, { recursive: true });
    await mkdir(henchDir, { recursive: true });
    await mkdir(join(henchDir, "runs"), { recursive: true });

    ctx = {
      projectDir: tmpDir,
      svDir: join(tmpDir, ".sourcevision"),
      rexDir,
      dev: false,
    };

    broadcastMessages = [];
    broadcastFn = vi.fn((data: unknown) => {
      broadcastMessages.push(data);
    });

    const result = await startTestServer(ctx, broadcastFn);
    server = result.server;
    port = result.port;
  });

  afterEach(async () => {
    // Await the close before removing the directory: on Windows the still-open
    // server handle is what makes the removal fail, so the order matters.
    await closeRouteTestServer(server);
    // Same reason as the sibling describe block above: a still-running spawned
    // child holds a CWD lock on tmpDir and removal fails with EBUSY on Windows.
    // This block spawns too, so it needs the same teardown.
    await shutdownActiveExecutions(500).catch(() => {});
    await removeTestDir(tmpDir);
  });

  it("broadcasts execution progress events when task is triggered", async () => {
    await writeFile(
      join(rexDir, "prd.json"),
      JSON.stringify(makePRD([
        { id: "task-bc", title: "Broadcast Task", status: "pending", level: "task" },
      ]), null, 2),
    );

    const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: "task-bc" }),
    });
    expect(res.status).toBe(202);

    // Wait for the spawn to REACH a terminal state rather than sleeping a fixed
    // interval. There is no hench binary in the test environment so the run
    // fails fast, but "fast" is not bounded: under full-suite parallel load on
    // Windows the spawn, its failure, and the broadcast together exceeded the
    // 200ms this used to sleep, and the last recorded state was still
    // "starting" when the assertions ran. Poll for the work instead of guessing
    // the wall clock (TESTING.md, flake family 3).
    await vi.waitFor(() => {
      expect(broadcastMessages.length).toBeGreaterThan(0);
      const last = (broadcastMessages.at(-1) as Record<string, unknown>).state as Record<string, unknown>;
      expect(["completed", "failed"]).toContain(last.status);
    }, { timeout: 5_000 });

    expect(broadcastFn).toHaveBeenCalled();

    // All broadcasts should be of type hench:task-execution-progress
    for (const msg of broadcastMessages) {
      const m = msg as Record<string, unknown>;
      expect(m.type).toBe("hench:task-execution-progress");
      expect(m.timestamp).toBeDefined();
      const state = m.state as Record<string, unknown>;
      expect(state.taskId).toBe("task-bc");
      expect(state.taskTitle).toBe("Broadcast Task");
      expect(state.runId).toBeDefined();
      expect(state.startedAt).toBeDefined();
    }

    // First broadcast should be "starting", last should be terminal
    const firstState = (broadcastMessages[0] as Record<string, unknown>).state as Record<string, unknown>;
    expect(firstState.status).toBe("starting");

    const lastState = (broadcastMessages[broadcastMessages.length - 1] as Record<string, unknown>).state as Record<string, unknown>;
    expect(["completed", "failed"]).toContain(lastState.status);
    expect(lastState.finishedAt).toBeDefined();
  });
});

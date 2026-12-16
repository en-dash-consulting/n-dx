/**
 * A dashboard run that stops between tasks for the hub's update hold.
 *
 * hench prints `heldForUpdateOutcome(remaining)` and exits 0. The server must
 * record the run as held (not completed), offer it to the hub through
 * `POST /api/hench/execute/held/take` until `held/ack` acknowledges it, keep a
 * queue run confined to the queue, resume it unpinned when the hub replays
 * it with `resume: true`, and forget it when the operator stops it — after
 * which a replay answers 410.
 *
 * @see packages/web/src/server/routes-hench.ts — judgeResume, startExecution
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Server } from "node:http";

const { spawnManagedMock } = vi.hoisted(() => ({ spawnManagedMock: vi.fn() }));
vi.mock("@n-dx/llm-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@n-dx/llm-client")>();
  return { ...actual, spawnManaged: spawnManagedMock };
});

import { heldForUpdateOutcome } from "@n-dx/llm-client";
import type { ServerContext } from "../../../src/server/types.js";
import { handleHenchRoute, resetHenchRouteStateForTests, untakenHeldExecutions } from "../../../src/server/routes-hench.js";
import { startRouteTestServer, closeRouteTestServer } from "../../helpers/server-route-test-support.js";

describe("POST /api/hench/execute — paused for an update", () => {
  let tmpDir: string;
  let ctx: ServerContext;
  let server: Server;
  let port: number;
  let finish: (result: { exitCode: number; stdout: string; stderr: string }) => void;

  async function post(path: string, body?: Record<string, unknown>) {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) as Record<string, unknown> };
  }

  async function statusOf(): Promise<Record<string, unknown> | undefined> {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/execute/status`);
    const data = await res.json() as { executions: Array<Record<string, unknown>> };
    return data.executions.find((e) => e.taskId === "task-1");
  }

  /** Start task-1 in `mode`, then let the child print `stdout` and exit 0. */
  async function runAndHold(body: Record<string, unknown>, stdout: string) {
    expect((await post("execute", { taskId: "task-1", ...body })).status).toBe(202);
    finish({ exitCode: 0, stdout, stderr: "" });
    await vi.waitFor(async () => expect((await statusOf())?.status).toBe("held"), { timeout: 20_000 });
  }

  beforeEach(async () => {
    resetHenchRouteStateForTests();
    spawnManagedMock.mockReset();
    spawnManagedMock.mockImplementation(() => ({
      done: new Promise((resolve) => { finish = resolve; }),
      kill: vi.fn(() => true),
      pid: 4242,
    }));

    tmpDir = await mkdtemp(join(tmpdir(), "hench-execute-held-"));
    const rexDir = join(tmpDir, ".rex");
    await mkdir(join(rexDir, ".cache"), { recursive: true });
    await mkdir(join(tmpDir, ".hench", "runs"), { recursive: true });
    await writeFile(
      join(rexDir, ".cache", "prd.json"),
      JSON.stringify({
        schema: "rex/v1",
        title: "held",
        items: [{ id: "task-1", title: "Add dark mode toggle", status: "pending", level: "task" }],
      }),
    );
    ctx = { projectDir: tmpDir, svDir: join(tmpDir, ".sourcevision"), rexDir, dev: false };
    const started = await startRouteTestServer((req, res) => Promise.resolve(handleHenchRoute(req, res, ctx)));
    server = started.server;
    port = started.port;
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("records the run as held with what is left, and offers it to the hub until acknowledged", async () => {
    await runAndHold({ mode: "iterations", iterations: 4, options: { requireUnblocked: true } }, `did one\n${heldForUpdateOutcome(3)}\n`);
    const state = await statusOf();
    expect(state).toMatchObject({ status: "held", remaining: 3 });
    expect(String(state?.lastOutput ?? "")).not.toContain("NDX_RUN_OUTCOME");

    const taken = await post("execute/held/take");
    const held = taken.data.held as Array<Record<string, unknown>>;
    expect(held).toEqual([
      expect.objectContaining({ taskId: "task-1", mode: "iterations", iterations: 3, options: { requireUnblocked: true } }),
    ]);
    expect(held[0].queueOnly).toBeUndefined();
    const heldId = held[0].heldId;
    expect(typeof heldId).toBe("string");

    // The answer was lost on the way: the same run is offered again, under the same id.
    const again = await post("execute/held/take");
    expect(again.data.held).toEqual(held);
    expect(untakenHeldExecutions()).toBe(1);

    expect((await post("execute/held/ack", { ids: [heldId] })).data).toEqual({ acknowledged: 1 });
    // Acknowledged: not offered again, and a repeated acknowledgment changes nothing.
    expect((await post("execute/held/take")).data).toEqual({ held: [], holding: [{ workspace: null, taskId: "task-1" }] });
    expect((await post("execute/held/ack", { ids: [heldId] })).data).toEqual({ acknowledged: 0 });
    expect(untakenHeldExecutions()).toBe(0);
  });

  it("refuses an acknowledgment that is not a list of ids", async () => {
    expect((await post("execute/held/ack", { ids: "x" })).status).toBe(400);
  });

  it("keeps a queue run's boundary: a mid-way pause resumes with --queue-only, as one run when one task is left", async () => {
    await runAndHold({ mode: "iterations", iterations: 2, queueOnly: true }, heldForUpdateOutcome(1));
    const held = (await post("execute/held/take")).data.held as Array<Record<string, unknown>>;
    expect(held).toEqual([expect.objectContaining({ taskId: "task-1", mode: "single", queueOnly: true })]);

    spawnManagedMock.mockClear();
    // The replay names no boundary; the held record does.
    expect((await post("execute", { taskId: "task-1", resume: true })).status).toBe(202);
    const args = (spawnManagedMock.mock.calls[0] as [string, string[]])[1];
    expect(args).toContain("--queue-only");
    expect(args.some((a) => a.startsWith("--task=") || a.startsWith("--iterations") || a === "--loop")).toBe(false);
  });

  it("keeps a queue run's boundary through a restart", async () => {
    await post("execute/held/restore", { held: [{ workspace: null, taskId: "task-1", mode: "iterations", iterations: 3, queueOnly: true }] });
    spawnManagedMock.mockClear();
    expect((await post("execute", { taskId: "task-1", mode: "iterations", iterations: 3, queueOnly: true, resume: true })).status).toBe(202);
    const args = (spawnManagedMock.mock.calls[0] as [string, string[]])[1];
    expect(args).toEqual(expect.arrayContaining(["--iterations=3", "--queue-only"]));
  });

  it("resumes a held loop unpinned, as a loop", async () => {
    await runAndHold({ mode: "loop" }, heldForUpdateOutcome(null));
    expect((await statusOf())?.remaining).toBeNull();

    spawnManagedMock.mockClear();
    const resumed = await post("execute", { taskId: "task-1", mode: "loop", resume: true });
    expect(resumed.status).toBe(202);
    const args = (spawnManagedMock.mock.calls[0] as [string, string[]])[1];
    expect(args).toContain("--loop");
    expect(args.some((a) => a.startsWith("--task="))).toBe(false);
    expect((await statusOf())?.status).not.toBe("held");
  });

  it("forgets a held run on Stop, and refuses its replay with 410", async () => {
    await runAndHold({ mode: "loop" }, heldForUpdateOutcome(null));
    const stopped = await post("execute/task-1/terminate");
    expect(stopped.status).toBe(200);
    expect(stopped.data.method).toBe("held-removed");
    expect(await statusOf()).toBeUndefined();
    // Neither offered nor held: the hub forgets a resume it had queued.
    expect((await post("execute/held/take")).data).toEqual({ held: [], holding: [] });
    expect((await post("execute", { taskId: "task-1", mode: "loop", resume: true })).status).toBe(410);
  });

  it("counts a held run as waiting for the hub until the hub acknowledges it, not when it is taken", async () => {
    await runAndHold({ mode: "loop" }, heldForUpdateOutcome(null));
    expect(untakenHeldExecutions()).toBe(1);
    const held = (await post("execute/held/take")).data.held as Array<{ heldId: string }>;
    expect(untakenHeldExecutions()).toBe(1);
    await post("execute/held/ack", { ids: [held[0].heldId] });
    expect(untakenHeldExecutions()).toBe(0);
  });

  it("takes a held run back after a restart: shown paused, resumed unpinned, removed by Stop", async () => {
    // A new server: nothing in memory. The hub gives back what it took from the old one.
    const restored = await post("execute/held/restore", {
      held: [{ workspace: null, taskId: "task-1", options: { requireUnblocked: true }, mode: "iterations", iterations: 3 }],
    });
    expect(restored).toMatchObject({ status: 200, data: { restored: 1 } });
    expect(await statusOf()).toMatchObject({ status: "held", remaining: 3, taskTitle: "Add dark mode toggle", mode: "iterations", iterations: 3 });
    // Already in the hub's queue: not offered again, and not counted as waiting for it.
    expect((await post("execute/held/take")).data).toEqual({ held: [], holding: [{ workspace: null, taskId: "task-1" }] });
    expect(untakenHeldExecutions()).toBe(0);

    const resumed = await post("execute", { taskId: "task-1", mode: "iterations", iterations: 3, options: { requireUnblocked: true }, resume: true });
    expect(resumed.status).toBe(202);
    const args = (spawnManagedMock.mock.calls[0] as [string, string[]])[1];
    expect(args).toContain("--iterations=3");
    expect(args.some((a) => a.startsWith("--task="))).toBe(false);
  });

  it("removes a restored held run on Stop, after which its replay is 410", async () => {
    await post("execute/held/restore", { held: [{ workspace: null, taskId: "task-1", mode: "loop" }] });
    expect((await post("execute/task-1/terminate")).data.method).toBe("held-removed");
    expect((await post("execute", { taskId: "task-1", mode: "loop", resume: true })).status).toBe(410);
  });

  it("refuses a restore whose options this server would refuse", async () => {
    const refused = await post("execute/held/restore", { held: [{ workspace: null, taskId: "task-1", options: { "--evil": true } }] });
    expect(refused.status).toBe(400);
    expect(await statusOf()).toBeUndefined();
  });

  it("refuses a resume the server never held", async () => {
    expect((await post("execute", { taskId: "task-1", resume: true })).status).toBe(410);
    expect(spawnManagedMock).not.toHaveBeenCalled();
  });

  it("treats an ordinary clean exit as completed", async () => {
    await post("execute", { taskId: "task-1" });
    finish({ exitCode: 0, stdout: "done\n", stderr: "" });
    await vi.waitFor(async () => expect((await statusOf())?.status).not.toBe("running"), { timeout: 20_000 });
    expect((await statusOf())?.status).not.toBe("held");
    expect((await post("execute/held/take")).data.held).toEqual([]);
  });
});

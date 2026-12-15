/**
 * A dashboard run that stops between tasks for the hub's update hold.
 *
 * hench prints `heldForUpdateOutcome(remaining)` and exits 0. The server must
 * record the run as held (not completed), hand it to the hub once through
 * `POST /api/hench/execute/held/take`, resume it unpinned when the hub replays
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
import { handleHenchRoute, resetHenchRouteStateForTests } from "../../../src/server/routes-hench.js";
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
    for (let i = 0; i < 50 && (await statusOf())?.status !== "held"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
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

  it("records the run as held with what is left, and hands it to the hub once", async () => {
    await runAndHold({ mode: "iterations", iterations: 4, options: { requireUnblocked: true } }, `did one\n${heldForUpdateOutcome(3)}\n`);
    const state = await statusOf();
    expect(state).toMatchObject({ status: "held", remaining: 3 });
    expect(String(state?.lastOutput ?? "")).not.toContain("NDX_RUN_OUTCOME");

    const taken = await post("execute/held/take");
    expect(taken.data.held).toEqual([
      expect.objectContaining({ taskId: "task-1", mode: "iterations", iterations: 3, options: { requireUnblocked: true } }),
    ]);
    // Taken once: the hub queues it, and asks again only for new ones.
    expect((await post("execute/held/take")).data.held).toEqual([]);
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
    expect((await post("execute/held/take")).data.held).toEqual([]);
    expect((await post("execute", { taskId: "task-1", mode: "loop", resume: true })).status).toBe(410);
  });

  it("refuses a resume the server never held", async () => {
    expect((await post("execute", { taskId: "task-1", resume: true })).status).toBe(410);
    expect(spawnManagedMock).not.toHaveBeenCalled();
  });

  it("treats an ordinary clean exit as completed", async () => {
    await post("execute", { taskId: "task-1" });
    finish({ exitCode: 0, stdout: "done\n", stderr: "" });
    for (let i = 0; i < 50 && (await statusOf())?.status === "running"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect((await statusOf())?.status).not.toBe("held");
    expect((await post("execute/held/take")).data.held).toEqual([]);
  });
});

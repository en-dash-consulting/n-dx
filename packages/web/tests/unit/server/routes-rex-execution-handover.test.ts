/**
 * An epic-by-epic run keeps its place only in its server's memory, so the hub
 * carries a paused one across a restart: `POST /api/rex/execute/handover/export`
 * on the old server, `…/handover/restore` on the new one. One the update hold
 * paused continues; one the operator paused stays paused.
 *
 * @see packages/web/src/server/routes-rex/execution.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer, type Server } from "node:http";

const { spawnManagedMock } = vi.hoisted(() => ({ spawnManagedMock: vi.fn() }));
vi.mock("@n-dx/llm-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@n-dx/llm-client")>();
  return { ...actual, spawnManaged: spawnManagedMock };
});

import { heldForUpdateOutcome } from "@n-dx/llm-client";
import { serializeDocument } from "@n-dx/rex";
import type { ServerContext } from "../../../src/server/types.js";
import { handleRexRoute, shutdownRexExecution } from "../../../src/server/routes-rex/index.js";
import { UPDATE_PAUSED_MESSAGE } from "../../../src/server/update-hold.js";
import { closeRouteTestServer } from "../../helpers/server-route-test-support.js";

const PRD = {
  schema: "rex/v1",
  title: "Epic run",
  items: [
    {
      id: "epic-1",
      title: "Epic One",
      status: "pending",
      level: "epic",
      priority: "high",
      children: [{ id: "task-1", title: "First Task", status: "pending", level: "task", priority: "high" }],
    },
  ],
};

function startServer(ctx: ServerContext): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      if (await handleRexRoute(req, res, ctx)) return;
      res.writeHead(404);
      res.end();
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: typeof addr === "object" && addr ? addr.port : 0 });
    });
  });
}

describe("epic-by-epic hand-over across a hub restart", () => {
  let tmpDir: string;
  let rexDir: string;
  const servers: Server[] = [];

  async function serve(workspace: string): Promise<(path: string, body?: unknown) => Promise<{ status: number; data: any }>> {
    const { server, port } = await startServer({ projectDir: tmpDir, svDir: join(tmpDir, ".sourcevision"), rexDir, dev: false, workspace });
    servers.push(server);
    return async (path, body) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/rex/${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: res.status, data: await res.json() };
    };
  }

  beforeEach(async () => {
    spawnManagedMock.mockReset();
    tmpDir = await mkdtemp(join(tmpdir(), "rex-epic-handover-"));
    rexDir = join(tmpDir, ".rex");
    await mkdir(rexDir, { recursive: true });
    await mkdir(join(tmpDir, ".sourcevision"), { recursive: true });
    await writeFile(join(rexDir, "prd.md"), serializeDocument(PRD as never));
  });

  afterEach(async () => {
    await shutdownRexExecution(0).catch(() => {});
    for (const server of servers.splice(0)) await closeRouteTestServer(server);
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("exports a run the hold paused, and the next server continues it", async () => {
    // The first hench stops between tasks for the hold; the resumed one runs on.
    spawnManagedMock
      .mockImplementationOnce(() => ({ done: Promise.resolve({ exitCode: 0, stdout: heldForUpdateOutcome(null), stderr: "" }), kill: vi.fn(), pid: undefined }))
      .mockImplementation(() => ({ done: new Promise(() => {}), kill: vi.fn(() => true), pid: undefined }));
    const before = await serve("before-restart");
    expect((await before("execute/epic-by-epic", {})).status).toBe(200);
    await vi.waitFor(async () => expect((await before("execute/status")).data.status).toBe("paused"));

    const exported = (await before("execute/handover/export", {})).data.runs;
    const mine = exported.filter((run: { workspace: string }) => run.workspace === "before-restart");
    expect(mine).toHaveLength(1);
    expect(mine[0].state).toMatchObject({ status: "paused", currentEpicIndex: 0, error: UPDATE_PAUSED_MESSAGE });

    const after = await serve("after-restart");
    const restored = await after("execute/handover/restore", { state: mine[0].state });
    expect(restored).toMatchObject({ status: 200, data: { status: "running" } });
    await vi.waitFor(() => expect(spawnManagedMock).toHaveBeenCalledTimes(2));
    expect((spawnManagedMock.mock.calls[1] as [string, string[]])[1]).toContain("--epic=epic-1");
    expect((await after("execute/status")).data.status).toBe("running");
  });

  it("keeps a run the operator paused paused", async () => {
    const after = await serve("user-paused");
    const state = { status: "paused", currentEpicIndex: 0, epics: [{ id: "epic-1", title: "Epic One", status: "pending", tasksTotal: 1, tasksCompleted: 0 }] };
    expect(await after("execute/handover/restore", { state })).toMatchObject({ status: 200, data: { status: "paused" } });
    expect((await after("execute/status")).data).toMatchObject({ status: "paused", totalEpics: 1 });
    expect(spawnManagedMock).not.toHaveBeenCalled();
    // A second one for the same workspace is refused.
    expect((await after("execute/handover/restore", { state })).status).toBe(409);
  });

  it("refuses a state that is not a paused run", async () => {
    const after = await serve("bad");
    expect((await after("execute/handover/restore", { state: { status: "running", currentEpicIndex: 0, epics: [] } })).status).toBe(400);
    expect((await after("execute/handover/restore", { state: { status: "paused", currentEpicIndex: 5, epics: [] } })).status).toBe(400);
  });
});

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
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer, type Server } from "node:http";

const { spawnManagedMock, restricted } = vi.hoisted(() => ({ spawnManagedMock: vi.fn(), restricted: { value: false } }));
// Resuming faces the same trust gate as a Resume press; a test flips it.
vi.mock("../../../src/server/trust-gate.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/server/trust-gate.js")>();
  return { ...actual, isProjectRestricted: () => restricted.value };
});
vi.mock("@n-dx/llm-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@n-dx/llm-client")>();
  return { ...actual, spawnManaged: spawnManagedMock };
});

import { RUN_OUTCOME_ENV, UPDATE_HOLD_ENV, writeHeldForUpdateOutcome, writeUpdateHold } from "@n-dx/llm-client";
import { serializeDocument } from "@n-dx/rex";
import type { ServerContext } from "../../../src/server/types.js";
import { handleRexRoute, shutdownRexExecution } from "../../../src/server/routes-rex/index.js";
import { takeUpdateHoldFile, UPDATE_PAUSED_MESSAGE } from "../../../src/server/update-hold.js";
import { closeRouteTestServer } from "../../helpers/server-route-test-support.js";

type SpawnOptions = { env: Record<string, string | undefined> };

/** How hench ends when it stops between tasks for the hold: the outcome in the file its server named, exit 0. */
function stoppedForHold(opts: SpawnOptions): { exitCode: number; stdout: string; stderr: string } {
  writeHeldForUpdateOutcome(opts.env[RUN_OUTCOME_ENV]!, null);
  return { exitCode: 0, stdout: "", stderr: "" };
}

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
    // The hold comes into force while the first hench runs, and the hold file is
    // still there for the next server to find.
    const holdFile = join(tmpDir, "update-hold.json");
    takeUpdateHoldFile({ [UPDATE_HOLD_ENV]: holdFile });
    spawnManagedMock
      .mockImplementationOnce((_bin: string, _args: string[], opts: SpawnOptions) => {
        // The epic run is given the hold file and an outcome file of its own.
        expect(opts.env[UPDATE_HOLD_ENV]).toBe(holdFile);
        writeUpdateHold(holdFile, { holder: "desktop", reason: "update", since: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString() });
        return { done: Promise.resolve(stoppedForHold(opts)), kill: vi.fn(), pid: undefined };
      })
      .mockImplementation(() => ({ done: new Promise(() => {}), kill: vi.fn(() => true), pid: undefined }));
    const before = await serve("before-restart");
    expect((await before("execute/epic-by-epic", {})).status).toBe(200);
    await vi.waitFor(async () => expect((await before("execute/status")).data.status).toBe("paused"));
    // The next server starts after the update, with no hold in force.
    rmSync(holdFile);
    takeUpdateHoldFile({});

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
    // The old server's slot is still paused for the update; continue it so it
    // is not resumed by a later test (the slots are module state).
    expect((await before("execute/resume", {})).status).toBe(200);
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

  describe("when the hold ends without a restart", () => {
    const holdFile = () => join(tmpDir, "update-hold.json");
    const hold = (expiresAt: string) =>
      writeUpdateHold(holdFile(), { holder: "desktop", reason: "update", since: new Date().toISOString(), expiresAt });

    beforeEach(() => {
      takeUpdateHoldFile({ [UPDATE_HOLD_ENV]: holdFile() });
      restricted.value = false;
    });
    afterEach(() => {
      takeUpdateHoldFile({});
    });

    /** A hench whose stop between tasks the test triggers; every later one never ends. */
    function henchStoppedByTest(): () => void {
      let stop!: () => void;
      spawnManagedMock
        .mockImplementationOnce((_bin: string, _args: string[], opts: SpawnOptions) => {
          const stopped = new Promise<{ exitCode: number; stdout: string; stderr: string }>((resolve) => {
            stop = () => resolve(stoppedForHold(opts));
          });
          return { done: stopped, kill: vi.fn(), pid: undefined };
        })
        .mockImplementation(() => ({ done: new Promise(() => {}), kill: vi.fn(() => true), pid: undefined }));
      // Set once the run is spawned, which is before any test calls it.
      return () => stop();
    }

    /** An epic run started before the hold, then stopped between tasks once it was in force. */
    async function pausedForUpdate() {
      const stop = henchStoppedByTest();
      const api = await serve("held");
      expect((await api("execute/epic-by-epic", {})).status).toBe(200);
      await vi.waitFor(() => expect(spawnManagedMock).toHaveBeenCalledTimes(1));
      hold(new Date(Date.now() + 60_000).toISOString());
      stop();
      await vi.waitFor(async () => expect((await api("execute/status")).data.status).toBe("paused"));
      return api;
    }

    it("resumes the run on release (a declined prompt) and picks the same epic up again", async () => {
      const api = await pausedForUpdate();
      expect((await api("execute/handover/resume-held", {})).data.resumed).toBe(0); // still held
      rmSync(holdFile());
      expect((await api("execute/handover/resume-held", {})).data.resumed).toBe(1);
      await vi.waitFor(() => expect(spawnManagedMock).toHaveBeenCalledTimes(2));
      expect((spawnManagedMock.mock.calls[1] as [string, string[]])[1]).toContain("--epic=epic-1");
      expect((await api("execute/status")).data).toMatchObject({ status: "running", currentEpicId: "epic-1" });
    });

    it("resumes the run when the hold expires (a failed download)", async () => {
      const api = await pausedForUpdate();
      hold(new Date(Date.now() - 1_000).toISOString());
      expect((await api("execute/handover/resume-held", {})).data.resumed).toBe(1);
      await vi.waitFor(() => expect(spawnManagedMock).toHaveBeenCalledTimes(2));
    });

    it("keeps a run the operator paused paused", async () => {
      spawnManagedMock.mockImplementation(() => ({ done: new Promise(() => {}), kill: vi.fn(() => true), pid: undefined }));
      const api = await serve("by-hand");
      expect((await api("execute/epic-by-epic", {})).status).toBe(200);
      expect((await api("execute/pause", {})).status).toBe(200);
      expect((await api("execute/handover/resume-held", {})).data.resumed).toBe(0);
      expect((await api("execute/status")).data.status).toBe("paused");
      expect(spawnManagedMock).toHaveBeenCalledTimes(1);
    });

    it("keeps the run paused while the repository's execution config is unaccepted", async () => {
      const api = await pausedForUpdate();
      rmSync(holdFile());
      restricted.value = true;
      expect((await api("execute/handover/resume-held", {})).data.resumed).toBe(0);
      expect((await api("execute/status")).data.status).toBe("paused");
      expect(spawnManagedMock).toHaveBeenCalledTimes(1);
      restricted.value = false;
      expect((await api("execute/handover/resume-held", {})).data.resumed).toBe(1);
    });

    it("carries on when the hold ends while hench is still winding down", async () => {
      const stop = henchStoppedByTest();
      const api = await serve("winding-down");
      expect((await api("execute/epic-by-epic", {})).status).toBe(200);
      await vi.waitFor(() => expect(spawnManagedMock).toHaveBeenCalledTimes(1));
      stop(); // hench saw the hold and stopped; the hold ended before the server read its exit
      expect(existsSync(holdFile())).toBe(false);
      await vi.waitFor(() => expect(spawnManagedMock).toHaveBeenCalledTimes(2));
      expect((await api("execute/status")).data.status).toBe("running");
    });
  });

  it("refuses a state that is not a paused run", async () => {
    const after = await serve("bad");
    expect((await after("execute/handover/restore", { state: { status: "running", currentEpicIndex: 0, epics: [] } })).status).toBe(400);
    expect((await after("execute/handover/restore", { state: { status: "paused", currentEpicIndex: 5, epics: [] } })).status).toBe(400);
  });
});

/**
 * The epic-by-epic engine's `hench run --loop` must watch the server: a server
 * killed outright (every external kill on Windows) runs no shutdown, and the
 * vendor CLI hench started through a `.cmd` shim would keep running. Only
 * this server's own hench, run by node, is spawned that way — a `hench` found
 * on PATH may be a shim that would sit between the server and the watch.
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

import { serializeDocument } from "@n-dx/rex";
import type { ServerContext } from "../../../src/server/types.js";
import { handleRexRoute, shutdownRexExecution } from "../../../src/server/routes-rex/index.js";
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

describe("epic-by-epic execution", () => {
  let tmpDir: string;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    spawnManagedMock.mockReset();
    // A run that never ends on its own; the shutdown below stops it.
    spawnManagedMock.mockImplementation(() => ({
      done: new Promise(() => {}),
      kill: vi.fn(() => true),
      pid: undefined,
    }));
    tmpDir = await mkdtemp(join(tmpdir(), "rex-epic-watch-"));
    const rexDir = join(tmpDir, ".rex");
    await mkdir(rexDir, { recursive: true });
    await mkdir(join(tmpDir, ".sourcevision"), { recursive: true });
    await writeFile(join(rexDir, "prd.md"), serializeDocument(PRD as never));
    ({ server, port } = await startServer({ projectDir: tmpDir, svDir: join(tmpDir, ".sourcevision"), rexDir, dev: false }));
  });

  afterEach(async () => {
    await shutdownRexExecution(0).catch(() => {});
    await closeRouteTestServer(server);
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("spawns this server's own hench with parentWatch", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/rex/execute/epic-by-epic`, { method: "POST", body: "{}" });
    expect(res.status, await res.text()).toBeLessThan(300);
    await vi.waitFor(() => expect(spawnManagedMock).toHaveBeenCalled());

    const [bin, args, options] = spawnManagedMock.mock.calls[0]!;
    expect(args).toEqual(expect.arrayContaining(["run", "--epic=epic-1", "--loop", "--auto"]));
    if (bin === "node") {
      expect(options).toMatchObject({ parentWatch: true });
    } else {
      expect(options).not.toHaveProperty("parentWatch");
    }
    // In this monorepo the server's own hench resolves, so the watch is on.
    expect(bin).toBe("node");
  });
});

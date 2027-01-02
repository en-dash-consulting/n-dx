/**
 * The dashboard's way past `ndx work`'s config refusal (c5a4d4c3, decision D2).
 *
 * A run start is refused, with the changed paths, while n-dx's own config
 * changed after the last run ended and no n-dx command wrote it, and
 * `POST /api/hench/config/accept` takes the change as reviewed without a run,
 * through this server's own `ndx config accept` (spawned, never imported).
 * The accept is refused while a run holds the config.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  holdConfigForRun, protectedConfigChangedSinceRun, protectedConfigRecordPath, recordProtectedConfig,
} from "@n-dx/llm-client";
import type { ServerContext } from "../../../src/server/types.js";
import { handleHenchRoute, resetHenchRouteStateForTests, shutdownActiveExecutions } from "../../../src/server/routes-hench.js";
import { startRouteTestServer, removeTestDir, type RouteTestServer } from "../../helpers/server-route-test-support.js";

/** Spawns `ndx config accept`, which spawns `hench config accept`: two node start-ups. */
const SPAWN_TIMEOUT_MS = 60_000;

let dir: string;
let server: RouteTestServer;

function post(path: string, body: unknown = {}): Promise<Response> {
  return fetch(`${server.baseUrl}/api/hench/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(async () => {
  resetHenchRouteStateForTests();
  dir = realpathSync.native(await mkdtemp(join(tmpdir(), "web-config-accept-")));
  await mkdir(join(dir, ".rex"), { recursive: true });
  await mkdir(join(dir, ".hench", "runs"), { recursive: true });
  await writeFile(join(dir, ".hench", "config.json"), JSON.stringify({ schema: "hench/v1" }));
  await writeFile(join(dir, ".n-dx.json"), "{}\n");
  await writeFile(
    join(dir, ".rex", "prd.json"),
    JSON.stringify({ schema: "rex/v1", title: "Test", items: [{ id: "task-1", title: "Task One", status: "pending", level: "task" }] }),
  );
  // What the last run left; then a change no n-dx command made.
  recordProtectedConfig(dir, [".n-dx.json", ".n-dx.local.json", ".mcp.json"]);
  await writeFile(join(dir, ".mcp.json"), "{}");
  const ctx: ServerContext = { projectDir: dir, svDir: join(dir, ".sourcevision"), rexDir: join(dir, ".rex"), dev: false };
  server = await startRouteTestServer((req, res) => Promise.resolve(handleHenchRoute(req, res, ctx)));
});

afterEach(async () => {
  await server.close();
  await shutdownActiveExecutions(500).catch(() => {});
  await removeTestDir(dir);
});

describe("a run start while n-dx's config changed since the last run", () => {
  it("is refused with the changed paths and the accept action, before anything spawns", async () => {
    const res = await post("execute", { taskId: "task-1" });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.configChanged).toBe(true);
    expect(body.paths).toEqual([".mcp.json"]);
    expect(body.error).toContain("n-dx's own config changed after the last run ended");
    expect(body.hint).toContain("config accept .");
  });

  it("is the verdict execute/check gives the hub, too", async () => {
    const res = await post("execute/check", { taskId: "task-1" });
    expect(res.status).toBe(200);
    const verdict = await res.json();
    expect(verdict).toMatchObject({ ok: false, status: 409, configChanged: true, paths: [".mcp.json"] });
  });
});

describe("POST /api/hench/config/accept", () => {
  it("records the change as accepted without a run, so the next start is not refused on it", async () => {
    const res = await post("config/accept");
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.accepted).toEqual([".mcp.json"]);
    expect(body.remaining).toEqual([]);
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
    // Accepted, not rewritten.
    expect(await readFile(join(dir, ".mcp.json"), "utf-8")).toBe("{}");

    const check = await (await post("execute/check", { taskId: "task-1" })).json();
    expect(check.configChanged).toBeUndefined();
  }, SPAWN_TIMEOUT_MS);

  it("accepts the files the user was shown when they are still what changed", async () => {
    const res = await post("config/accept", { paths: [".mcp.json"] });
    const body = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.accepted).toEqual([".mcp.json"]);
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
  }, SPAWN_TIMEOUT_MS);

  it("accepts nothing when another file changed since the list was shown, and answers with the new list", async () => {
    // A process that outlived the run writes another file after the refusal rendered [.mcp.json].
    await writeFile(join(dir, ".n-dx.local.json"), '{"hench":{"guard":{"env":{"allow":["*"]}}}}');
    const res = await post("config/accept", { paths: [".mcp.json"] });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("config-changed-again");
    expect(body.configChanged).toBe(true);
    expect([...body.paths].sort()).toEqual([".mcp.json", ".n-dx.local.json"]);
    // Neither was accepted.
    expect(protectedConfigChangedSinceRun(dir).sort()).toEqual([".mcp.json", ".n-dx.local.json"]);
  });

  const changes = async () => (await fetch(`${server.baseUrl}/api/hench/config/changes`)).json();

  it("shows what changed with a token, and accepts exactly that by it", async () => {
    const shown = await changes();
    expect(shown).toEqual({ paths: [".mcp.json"], token: expect.stringMatching(/^[0-9a-f]{32}$/) });

    const res = await post("config/accept", { token: shown.token });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: [".mcp.json"], remaining: [] });
    // Again: nothing stands in the way any more.
    expect(await (await post("config/accept", { token: shown.token })).json()).toEqual({ accepted: [], remaining: [] });
  }, SPAWN_TIMEOUT_MS);

  it("accepts nothing by token when a shown file changed again, and answers what is there now", async () => {
    const shown = await changes();
    await writeFile(join(dir, ".mcp.json"), '{"mcpServers":{}}');

    const res = await post("config/accept", { token: shown.token });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body).toMatchObject({ code: "config-changed-again", ...(await changes()) });
    expect(body.token).not.toBe(shown.token);
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".mcp.json"]);
  });

  it("refuses a token that is not one", async () => {
    for (const token of ["", "--expect=x", 7, null]) {
      expect((await post("config/accept", { token })).status, String(token)).toBe(400);
    }
  });

  it("says a lost record is lost, and never where it was", async () => {
    await rm(protectedConfigRecordPath(dir));
    const shown = await changes();
    expect(shown).toEqual({ paths: [], recordLost: true, token: expect.any(String) });

    const body = await (await post("config/accept", { token: shown.token })).json();
    expect(body.remaining).toEqual([]);
    expect(JSON.stringify(body)).not.toContain(protectedConfigRecordPath(dir));
    expect(protectedConfigChangedSinceRun(dir)).toEqual([]);
  }, SPAWN_TIMEOUT_MS);

  it("is refused while a run holds the config, and accepts nothing", async () => {
    const release = holdConfigForRun(dir);
    try {
      const res = await post("config/accept");
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.code).toBe("run-in-progress");
      expect(body.run.pid).toBe(process.pid);
      expect(body.error).toMatch(/A run is in progress \(pid \d+, started .*\), so nothing was accepted/);
    } finally {
      release();
    }
    expect(protectedConfigChangedSinceRun(dir)).toEqual([".mcp.json"]);
  });
});

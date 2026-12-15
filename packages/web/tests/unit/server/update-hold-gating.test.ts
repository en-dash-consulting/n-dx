/**
 * Work the hub's queue does not see is refused while it holds new work for an
 * update: an epic-by-epic start or resume, the dashboard's background
 * commands, and rex's analyze job each answer 503 with the paused message.
 * With no hold — no file, or an expired one — the gate lets them through.
 *
 * @see packages/web/src/server/update-hold.ts
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Server } from "node:http";
import { UPDATE_HOLD_ENV, writeUpdateHold } from "@n-dx/llm-client";
import type { ServerContext } from "../../../src/server/types.js";
import { handleCommandsRoute } from "../../../src/server/routes-commands.js";
import { routeExecution } from "../../../src/server/routes-rex/execution.js";
import { routeProposals } from "../../../src/server/routes-rex-analysis.js";
import { heldForUpdate, UPDATE_PAUSED_MESSAGE } from "../../../src/server/update-hold.js";
import { startRouteTestServer, closeRouteTestServer } from "../../helpers/server-route-test-support.js";

describe("refusing unqueued work while held for an update", () => {
  let tmpDir: string;
  let holdFile: string;
  let server: Server;
  let port: number;
  const saved = process.env[UPDATE_HOLD_ENV];

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), "update-hold-gating-"));
    await mkdir(join(tmpDir, ".rex"), { recursive: true });
    holdFile = join(tmpDir, "home", "update-hold.json");
    process.env[UPDATE_HOLD_ENV] = holdFile;
    const ctx: ServerContext = { projectDir: tmpDir, svDir: join(tmpDir, ".sourcevision"), rexDir: join(tmpDir, ".rex"), dev: false };
    const started = await startRouteTestServer((req, res) => {
      const url = (req.url ?? "/").split("?")[0];
      const method = req.method ?? "GET";
      if (url.startsWith("/api/rex/")) {
        const path = url.slice("/api/rex/".length);
        if (path.startsWith("execute/")) return Promise.resolve(routeExecution(path, method, req, res, ctx));
        return Promise.resolve(routeProposals(path, method, req, res, ctx));
      }
      return Promise.resolve(handleCommandsRoute(req, res, ctx));
    });
    server = started.server;
    port = started.port;
  });

  afterEach(async () => {
    await closeRouteTestServer(server);
    if (saved === undefined) delete process.env[UPDATE_HOLD_ENV];
    else process.env[UPDATE_HOLD_ENV] = saved;
    await rm(tmpDir, { recursive: true, force: true });
  });

  function hold(expiresInMs: number): void {
    const now = Date.now();
    writeUpdateHold(holdFile, {
      holder: "desktop",
      reason: "update",
      since: new Date(now).toISOString(),
      expiresAt: new Date(now + expiresInMs).toISOString(),
    });
  }

  const post = async (path: string) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) as { error?: string } };
  };

  const GATED = [
    "/api/rex/execute/epic-by-epic",
    "/api/rex/execute/resume",
    "/api/rex/analyze",
    "/api/commands/sv-analyze",
    "/api/commands/recommend",
    "/api/commands/self-heal",
    "/api/commands/refresh",
    "/api/commands/ci",
    "/api/commands/reshape",
    "/api/commands/init",
  ];

  it.each(GATED)("refuses %s with the paused message", async (path) => {
    hold(60_000);
    const { status, body } = await post(path);
    expect(status).toBe(503);
    expect(body.error).toBe(UPDATE_PAUSED_MESSAGE);
  });

  it("is not held with no file, an expired file or a malformed one", async () => {
    expect(heldForUpdate()).toBe(false);
    hold(-1_000);
    expect(heldForUpdate()).toBe(false);
    hold(60_000);
    expect(heldForUpdate()).toBe(true);
    expect(heldForUpdate({})).toBe(false);
  });

  it("lets a start through when nothing is held", async () => {
    hold(-1_000);
    // Past the gate, the route finds no PRD: a 404, and nothing spawned.
    const { status, body } = await post("/api/rex/execute/epic-by-epic");
    expect(body.error).not.toBe(UPDATE_PAUSED_MESSAGE);
    expect(status).toBe(404);
  });
});

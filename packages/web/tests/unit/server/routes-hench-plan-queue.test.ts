/**
 * GET /api/hench/plan-queue: the planner plans v2 PRDs only, so a v1 project
 * gets `200 { layout: "v1" }` without a spawn, while a planner failure on a
 * v2 PRD is still a 500.
 */

import { mkdirSync, mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { execMock } = vi.hoisted(() => ({ execMock: vi.fn() }));
vi.mock("@n-dx/llm-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@n-dx/llm-client")>();
  return { ...actual, exec: execMock };
});

import { handleHenchRoute, readQueuePlan } from "../../../src/server/routes-hench.js";
import type { ServerContext } from "../../../src/server/types.js";
import { closeRouteTestServer, removeTestDir } from "../../helpers/server-route-test-support.js";

const planSpawns = (): number => execMock.mock.calls.filter(([, args]) => (args as string[]).includes("--plan-queue")).length;

let root: string;
let ctx: ServerContext;
let server: Server;
let port: number;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "plan-queue-"));
  mkdirSync(join(root, ".rex", "prd_tree"), { recursive: true });
  ctx = { projectDir: root, svDir: join(root, ".sourcevision"), rexDir: join(root, ".rex"), dev: false };
  server = createServer((req, res) => {
    void Promise.resolve(handleHenchRoute(req, res, ctx)).then((handled) => {
      if (!handled) { res.writeHead(404); res.end(); }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  port = typeof addr === "object" && addr ? addr.port : 0;
});

afterEach(async () => {
  execMock.mockReset();
  await closeRouteTestServer(server);
  await removeTestDir(root);
});

describe("GET /api/hench/plan-queue", () => {
  it("answers 200 { layout: \"v1\" } on a v1 PRD without spawning the planner", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/plan-queue`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ layout: "v1" });
    expect(planSpawns()).toBe(0);
  });

  it("still answers 500 when the planner fails on a v2 PRD", async () => {
    mkdirSync(join(root, ".rex", "product"));
    execMock.mockResolvedValue({ launched: true, exitCode: 1, stdout: "", stderr: "boom" });
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/plan-queue`);
    expect(res.status).toBe(500);
    expect((await res.json() as { error: string }).error).toMatch(/work --plan-queue' did not complete: boom$/);
    expect(planSpawns()).toBe(1);
  });
});

describe("readQueuePlan on a v1 PRD", () => {
  it("reports v1 and how to migrate, without spawning, for the Sidecar run-plan card", async () => {
    const read = await readQueuePlan(ctx);
    expect(read).toMatchObject({ ok: false, layout: "v1" });
    expect(!read.ok && read.failure).toMatch(/plans v2 PRDs .*still on v1\. Run '[\w-]+ migrate'/);
    expect(planSpawns()).toBe(0);
  });
});

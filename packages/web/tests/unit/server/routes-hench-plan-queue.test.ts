/**
 * GET /api/hench/plan-queue: the planner plans v2 PRDs only, so a v1 project
 * gets `200 { layout: "v1" }` without a spawn, while a planner failure on a
 * v2 PRD is still a 500. A project with no PRD gets `200 { layout: "none" }`.
 *
 * Those early answers hold only when hench plans from the layout's rex
 * folder: hench's `rexDir` (`.hench/config.json`, then the `hench` sections of
 * `.n-dx.json` and `.n-dx.local.json`) can point the planner elsewhere, and
 * then the planner answers.
 */

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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

const PLAN = { lanes: [], excluded: [], activeRuns: 0, runLimit: 3, summary: "Nothing ready to plan." };

function writeJson(path: string, value: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
}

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

  it("answers 200 { layout: \"none\" } without spawning the planner when the project has no PRD", async () => {
    await removeTestDir(join(root, ".rex"));
    const res = await fetch(`http://127.0.0.1:${port}/api/hench/plan-queue`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ layout: "none" });
    expect(planSpawns()).toBe(0);
  });
});

describe("GET /api/hench/plan-queue reads the folder hench plans from", () => {
  const getPlanQueue = () => fetch(`http://127.0.0.1:${port}/api/hench/plan-queue`);

  beforeEach(() => {
    mkdirSync(join(root, "prd-elsewhere", "product"), { recursive: true });
    execMock.mockResolvedValue({ launched: true, exitCode: 0, stdout: JSON.stringify(PLAN), stderr: "" });
  });

  const layers: Array<[string, () => void]> = [
    ["hench config.json", () => writeJson(join(root, ".hench", "config.json"), { rexDir: "prd-elsewhere" })],
    [".n-dx.json", () => writeJson(join(root, ".n-dx.json"), { hench: { rexDir: "prd-elsewhere" } })],
    [".n-dx.local.json", () => {
      writeJson(join(root, ".n-dx.json"), { hench: { rexDir: ".rex" } });
      writeJson(join(root, ".n-dx.local.json"), { hench: { rexDir: "prd-elsewhere" } });
    }],
  ];
  for (const [layer, configure] of layers) {
    it(`spawns the planner and returns its plan when ${layer} points hench at a v2 PRD outside the layout's v1 folder`, async () => {
      writeJson(join(root, ".hench", "config.json"), { rexDir: ".rex" });
      configure();
      const res = await getPlanQueue();
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ summary: PLAN.summary, lanes: [] });
      expect(planSpawns()).toBe(1);
    });
  }

  it("passes the planner's failure through as a 500 when hench points at a v1 PRD outside the layout's v2 folder", async () => {
    mkdirSync(join(root, ".rex", "product"));
    mkdirSync(join(root, "v1-elsewhere", "prd_tree"), { recursive: true });
    writeJson(join(root, ".hench", "config.json"), { rexDir: "v1-elsewhere" });
    execMock.mockResolvedValue({ launched: true, exitCode: 1, stdout: "", stderr: "still on v1" });
    const res = await getPlanQueue();
    expect(res.status).toBe(500);
    expect((await res.json() as { error: string }).error).toMatch(/did not complete: still on v1$/);
    expect(planSpawns()).toBe(1);
  });

  it("defers to the planner when hench's config.json cannot be parsed", async () => {
    writeJson(join(root, ".hench", "config.json"), "{ not json");
    const res = await getPlanQueue();
    expect(res.status).toBe(200);
    expect(planSpawns()).toBe(1);
  });

  it("defers to the planner when a layer's rexDir is not a string", async () => {
    writeJson(join(root, ".hench", "config.json"), { rexDir: ".rex" });
    writeJson(join(root, ".n-dx.json"), { hench: { rexDir: 7 } });
    const res = await getPlanQueue();
    expect(res.status).toBe(200);
    expect(planSpawns()).toBe(1);
  });

  for (const rexDir of [".rex", ".ndx/rex"]) {
    it(`counts rexDir "${rexDir}" on the .ndx layout as the layout's folder: v1, no spawn`, async () => {
      await removeTestDir(join(root, ".rex"));
      mkdirSync(join(root, ".ndx", "rex", "prd_tree"), { recursive: true });
      writeJson(join(root, ".ndx", "hench", "config.json"), { rexDir });
      ctx = { ...ctx, rexDir: join(root, ".ndx", "rex") };
      const res = await getPlanQueue();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ layout: "v1" });
      expect(planSpawns()).toBe(0);
    });
  }
});

describe("readQueuePlan with no PRD", () => {
  it("reports none and how to set one up, without spawning, for the Sidecar run-plan card", async () => {
    await removeTestDir(join(root, ".rex"));
    const read = await readQueuePlan(ctx);
    expect(read).toMatchObject({ ok: false, layout: "none" });
    expect(!read.ok && read.failure).toMatch(/has no PRD yet\. Run '[\w-]+ init'/);
    expect(!read.ok && read.failure).not.toMatch(/migrate/);
    expect(planSpawns()).toBe(0);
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

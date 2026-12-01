/**
 * `GET /api/hench/trends` — Work's Statistics carousel: one row per UTC day of
 * leaf PRD items completed and runs finished, failed, completed and their
 * tokens, plus the sprint length Settings holds.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resolveLayout } from "@n-dx/llm-client";
import {
  DEFAULT_TREND_DAYS,
  MAX_TREND_DAYS,
  computeWorkTrends,
  handleWorkTrendsRoute,
  parseTrendDays,
} from "../../../src/server/routes-work-trends.js";
import { startRouteTestServer, removeTestDir, type RouteTestServer } from "../../helpers/server-route-test-support.js";

const NOW = Date.parse("2026-11-30T15:00:00Z");

describe("computeWorkTrends", () => {
  it("returns one row per day, oldest first, ending today (UTC)", () => {
    const rows = computeWorkTrends([], [], { days: 3, now: NOW });
    expect(rows.map((r) => r.date)).toEqual(["2026-11-28", "2026-11-29", "2026-11-30"]);
    expect(rows[0]).toEqual({ date: "2026-11-28", tasksCompleted: 0, runsFinished: 0, runsFailed: 0, runsCompleted: 0, tokens: 0 });
  });

  it("counts completed leaf items on their completion day, not parents or open items", () => {
    const rows = computeWorkTrends([
      { status: "completed", completedAt: "2026-11-30T01:00:00Z" },
      { status: "completed", completedAt: "2026-11-29T23:59:00Z" },
      { status: "completed", completedAt: "2026-11-30T02:00:00Z", children: [{}] },
      { status: "pending", completedAt: "2026-11-30T02:00:00Z" },
      { status: "completed" },
      { status: "completed", completedAt: "2026-10-01T00:00:00Z" },
    ], [], { days: 2, now: NOW });
    expect(rows.map((r) => r.tasksCompleted)).toEqual([1, 1]);
  });

  it("counts finished runs by outcome with their tokens, skipping running ones", () => {
    const rows = computeWorkTrends([], [
      { status: "completed", finishedAt: "2026-11-30T03:00:00Z", tokenUsage: { input: 100, output: 50, cacheReadInput: 10 } },
      { status: "failed", finishedAt: "2026-11-30T04:00:00Z", tokenUsage: { input: 5, output: 5 } },
      { status: "timeout", finishedAt: "2026-11-30T05:00:00Z" },
      { status: "running", finishedAt: "2026-11-30T05:00:00Z" },
      { status: "completed", finishedAt: "not a date" },
    ], { days: 1, now: NOW });
    expect(rows[0]).toMatchObject({ runsFinished: 3, runsFailed: 2, runsCompleted: 1, tokens: 170 });
  });
});

describe("parseTrendDays", () => {
  it("defaults, clamps and ignores junk", () => {
    expect(parseTrendDays("/api/hench/trends")).toBe(DEFAULT_TREND_DAYS);
    expect(parseTrendDays("/api/hench/trends?days=7")).toBe(7);
    expect(parseTrendDays("/api/hench/trends?days=0")).toBe(1);
    expect(parseTrendDays("/api/hench/trends?days=99999")).toBe(MAX_TREND_DAYS);
    expect(parseTrendDays("/api/hench/trends?days=abc")).toBe(DEFAULT_TREND_DAYS);
  });
});

describe("GET /api/hench/trends", () => {
  let projectDir: string;
  let server: RouteTestServer;

  beforeEach(async () => {
    projectDir = await mkdtemp(join(tmpdir(), "ndx-work-trends-"));
    server = await startRouteTestServer((req, res) =>
      Promise.resolve(handleWorkTrendsRoute(req, res, { projectDir, rexDir: join(projectDir, ".rex") } as never)),
    );
  });

  afterEach(async () => {
    await server.close();
    await removeTestDir(projectDir);
  });

  it("answers empty days and the default sprint length for a bare project", async () => {
    const res = await fetch(`${server.baseUrl}/api/hench/trends?days=5`);
    expect(res.status).toBe(200);
    const body = await res.json() as { sprintDays: number; days: unknown[] };
    expect(body.sprintDays).toBe(14);
    expect(body.days).toHaveLength(5);
  });

  it("reads today's finished runs from the runs directory and the sprint length from the config", async () => {
    const layout = resolveLayout(projectDir);
    await writeFile(layout.configFile, JSON.stringify({ web: { sprintDays: 7 } }));
    const runsDir = join(layout.henchDir, "runs");
    await mkdir(runsDir, { recursive: true });
    const finishedAt = new Date().toISOString();
    await writeFile(join(runsDir, "r1.json"), JSON.stringify({ id: "r1", status: "failed", finishedAt, tokenUsage: { input: 3, output: 4 } }));
    await writeFile(join(runsDir, "broken.json"), "{");

    const body = await (await fetch(`${server.baseUrl}/api/hench/trends?days=1`)).json() as { sprintDays: number; days: Array<Record<string, number>> };
    expect(body.sprintDays).toBe(7);
    expect(body.days[0]).toMatchObject({ runsFinished: 1, runsFailed: 1, tokens: 7 });
  });

  it("refuses other methods", async () => {
    expect((await fetch(`${server.baseUrl}/api/hench/trends`, { method: "POST" })).status).toBe(405);
  });
});

/**
 * One run record with a 1-hour cache-write share must cost the same on every
 * surface that prices it: `ndx usage`, rex's item rollup, the dashboard's
 * utilization, task usage, live and run views, and hench's spend cap.
 *
 * The packages price it separately and only the built artifacts can be loaded
 * side by side, so this imports dist/ like cross-package-contracts.test.js.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aggregateTokenUsage, estimateCost, readRunTokensFromHench } from "../../packages/rex/dist/public.js";
import { priceRunUsd } from "../../packages/hench/dist/agent/lifecycle/spend-cap.js";
import { IncrementalTaskUsageAggregator } from "../../packages/web/dist/server/task-usage.js";
import { handleHenchRoute } from "../../packages/web/dist/server/routes-hench.js";
import { buildLiveSnapshot } from "../../packages/web/dist/server/routes-live.js";
import { buildLiveTaskSnapshot } from "../../packages/web/dist/server/routes-live-task.js";
import { handleTokenUsageRoute, resetAggregationCache } from "../../packages/web/dist/server/routes-token-usage.js";

/** The estimates route needs a few finished runs before it answers. */
const RUNS = 5;
const TOTAL_TOKENS = 1_000_000 + 100_000 + 2_000_000 + 4_000_000;
const PLAIN = { input: 1_000_000, output: 100_000, cacheCreationInput: 2_000_000, cacheReadInput: 4_000_000 };
const SPLIT = { ...PLAIN, cacheCreation1hInput: 1_500_000 };

// claude-opus-5 bills $5 input and $25 output per million; cache reads 0.1x input,
// writes 1.25x for 5 minutes and 2x for 1 hour.
const COST_PLAIN = 5 + 2.5 + 2 * 6.25 + 4 * 0.5;
const COST_SPLIT = 5 + 2.5 + 0.5 * 6.25 + 1.5 * 10 + 4 * 0.5;

let dir;
let ctx;
let server;
let base;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "cache-1h-parity-"));
  ctx = { projectDir: dir, svDir: join(dir, ".sourcevision"), rexDir: join(dir, ".rex"), dev: false, workspace: "main" };
  mkdirSync(ctx.rexDir);
  resetAggregationCache();
  server = createServer(async (req, res) => {
    if (await handleTokenUsageRoute(req, res, ctx)) return;
    if (await handleHenchRoute(req, res, ctx)) return;
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
});

const getJson = async (path) => {
  const res = await fetch(base + path, { headers: { connection: "close" } });
  expect(res.status).toBe(200);
  return res.json();
};

/** What each surface says one run costs, and how many tokens it says the run used. */
async function readSurfaces(tokenUsage) {
  const now = Date.now();
  const at = new Date(now).toISOString();
  const runsDir = join(dir, ".hench", "runs");
  mkdirSync(runsDir, { recursive: true });
  const record = {
    status: "completed", startedAt: at, finishedAt: at, lastActivityAt: at, turns: 1, model: "claude-opus-5",
    tokenUsage,
    // The shape hench saves: one combined cached count.
    tokens: { input: PLAIN.input, output: PLAIN.output, cached: 6_000_000, total: TOTAL_TOKENS, cachedProvenance: "measured" },
    turnTokenUsage: [{ turn: 1, vendor: "claude", model: "claude-opus-5", ...tokenUsage }],
    toolCalls: [],
  };
  for (let i = 0; i < RUNS; i++) {
    writeFileSync(join(runsDir, `r${i}.json`), JSON.stringify({ ...record, id: `r${i}`, taskId: `t${i}`, taskTitle: `Task ${i}` }));
  }

  const usage = await aggregateTokenUsage([], dir);
  const rollup = (await readRunTokensFromHench(dir)).find((row) => row.itemId === "t0").tokens;
  const summary = await getJson("/api/token/summary");
  const task = (await new IncrementalTaskUsageAggregator(runsDir).getTaskUsage()).t0;
  const { spend } = buildLiveSnapshot(ctx, {
    listWorkspaces: () => [{ key: "main", path: dir, branch: "main", isAnchor: true }],
    memoryFloorBytes: () => 1,
  }, now).machine;
  const [liveTask] = buildLiveTaskSnapshot(ctx, "t0", now).runs;
  const { overall } = await getJson("/api/hench/estimates");
  const totalOf = (u) => u.totalInputTokens + u.totalOutputTokens + u.totalCacheCreationTokens + u.totalCacheReadTokens;

  return {
    cost: {
      "ndx usage": estimateCost(usage).totalRaw / RUNS,
      "rex item rollup": rollup.costUsd,
      "dashboard utilization": summary.cost.totalRaw / RUNS,
      "task usage": task.costUsd,
      "live view": spend.todayUsd / RUNS,
      "live task view": liveTask.costUsd,
      "run view": overall.costUsd,
      "hench spend cap": priceRunUsd(record),
    },
    tokens: {
      "ndx usage": totalOf(usage) / RUNS,
      "rex item rollup": rollup.total,
      "dashboard utilization": totalOf(summary.usage) / RUNS,
      "task usage": task.totalTokens,
      "live view": spend.todayTokens / RUNS,
      "live task view": liveTask.tokens.total,
      "run view": overall.tokens,
    },
  };
}

describe("a run's 1-hour cache writes", () => {
  it.each([
    ["with the split", SPLIT, COST_SPLIT],
    ["without it, at the 5-minute price", PLAIN, COST_PLAIN],
  ])("cost the same on every surface %s, with the same token total", async (_name, tokenUsage, expected) => {
    const { cost, tokens } = await readSurfaces(tokenUsage);
    for (const [surface, usd] of Object.entries(cost)) expect(usd, surface).toBeCloseTo(expected, 8);
    for (const [surface, count] of Object.entries(tokens)) expect(count, surface).toBe(TOTAL_TOKENS);
  });
});

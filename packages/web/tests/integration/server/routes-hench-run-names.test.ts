/**
 * Run rows name their task as PRD rows do: the served PRD's short title rides
 * along with the run's own `taskTitle`, in the list and the detail.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { ServerContext } from "../../../src/server/types.js";
import { handleHenchRoute, closeWorktreeRunWatchers } from "../../../src/server/routes-hench.js";
import { startRouteTestServer, closeRouteTestServer, type RouteTestServer } from "../../helpers/server-route-test-support.js";

let projectDir: string;
let server: RouteTestServer;

function writeRun(runsDir: string, id: string, taskId: string, taskTitle: string): void {
  writeFileSync(join(runsDir, `${id}.json`), JSON.stringify({
    id, taskId, taskTitle, startedAt: `2026-09-01T10:0${id.length % 10}:00.000Z`, status: "completed", turns: 1,
    tokenUsage: { input: 1, output: 1 }, model: "sonnet",
  }));
}

beforeAll(async () => {
  projectDir = mkdtempSync(join(tmpdir(), "hench-run-names-"));
  const runsDir = join(projectDir, ".hench", "runs");
  mkdirSync(runsDir, { recursive: true });
  mkdirSync(join(projectDir, ".rex", ".cache"), { recursive: true });
  writeFileSync(join(projectDir, ".rex", ".cache", "prd.json"), JSON.stringify({
    schema: "rex/v1",
    title: "p",
    items: [{
      id: "e1", title: "Epic", level: "epic", status: "pending",
      children: [
        { id: "t1", title: "Let shoppers pay with a phone wallet", shortTitle: "Wallets", summary: "Pay by phone.", level: "task", status: "pending" },
        { id: "t2", title: "Plain task", level: "task", status: "pending" },
      ],
    }],
  }));
  writeRun(runsDir, "run-a", "t1", "Let shoppers pay with a phone wallet");
  writeRun(runsDir, "run-bb", "t2", "Plain task");
  writeRun(runsDir, "run-ccc", "gone", "Deleted task");
  const ctx: ServerContext = { projectDir, svDir: join(projectDir, ".sourcevision"), rexDir: join(projectDir, ".rex"), dev: false };
  server = await startRouteTestServer((req, res) => handleHenchRoute(req, res, ctx, (() => {}) as never));
});

afterAll(async () => {
  closeWorktreeRunWatchers();
  await closeRouteTestServer(server.server);
  rmSync(projectDir, { recursive: true, force: true });
});

describe("run task names", () => {
  it("the runs list carries each task's short title from the PRD, and nothing for a task without one", async () => {
    const { runs } = await (await fetch(`${server.baseUrl}/api/hench/runs`)).json() as { runs: Array<Record<string, unknown>> };
    const byId = Object.fromEntries(runs.map((r) => [r.id, r]));
    expect(byId["run-a"]).toMatchObject({ taskTitle: "Let shoppers pay with a phone wallet", taskShortTitle: "Wallets" });
    expect(byId["run-a"]).not.toHaveProperty("taskSummary");
    expect(byId["run-bb"]).not.toHaveProperty("taskShortTitle");
    expect(byId["run-ccc"]).not.toHaveProperty("taskShortTitle");
  });

  it("the run detail carries it too", async () => {
    const run = await (await fetch(`${server.baseUrl}/api/hench/runs/run-a`)).json() as Record<string, unknown>;
    expect(run).toMatchObject({ taskShortTitle: "Wallets" });
    const plain = await (await fetch(`${server.baseUrl}/api/hench/runs/run-bb`)).json() as Record<string, unknown>;
    expect(plain).not.toHaveProperty("taskShortTitle");
  });
});

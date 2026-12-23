/**
 * `--queue-only`: the run the dashboard's Run button starts on the planned
 * run queue. It works through the queue and nothing else.
 *
 *  - the explicit first task leaves the queue as it starts, so a finished
 *    task is never left at the head to be refused on the next Run
 *  - later iterations take from the queue, and when nothing queued can run
 *    the run ends: rex's own next task is never started in its place
 *  - an item that cannot run now keeps its place
 *
 * The agent loop is mocked: what is under test is which task each iteration
 * selects and what the queue holds afterwards, not what a task does.
 *
 * @see packages/hench/src/cli/commands/run.ts — runOne's queue step
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Mock } from "vitest";

vi.mock("../../src/agent/lifecycle/loop.js", () => ({ agentLoop: vi.fn() }));
vi.mock("../../src/quota/index.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/quota/index.js")>()),
  checkQuotaRemaining: vi.fn(async () => []),
}));

import { agentLoop } from "../../src/agent/lifecycle/loop.js";
import { cmdRun } from "../../src/cli/commands/run.js";
import { resolveStore } from "../../src/prd/rex-gateway.js";
import { readRunQueue, writeRunQueue } from "../../src/queue/run-queue.js";
import { loadConfig, saveConfig } from "../../src/store/config.js";
import { setupProjectDir, cleanupProjectDir, commitGitFixtureBaseline } from "../helpers/index.js";

const DOC = {
  schema: "rex/v1",
  title: "Queue Only",
  items: [
    {
      id: "epic-1",
      title: "Queue Epic",
      level: "epic" as const,
      status: "pending" as const,
      children: [
        { id: "t-unqueued", title: "Rex would pick this", level: "task" as const, status: "pending" as const, priority: "critical" as const },
        { id: "t-a", title: "Queued A", level: "task" as const, status: "pending" as const, priority: "low" as const },
        { id: "t-b", title: "Queued B", level: "task" as const, status: "pending" as const, priority: "low" as const },
        { id: "t-deferred", title: "Deferred for now", level: "task" as const, status: "deferred" as const },
      ],
    },
  ],
};

let projectDir: string;
let henchDir: string;
let rexDir: string;
let log: Mock;

const mockedAgentLoop = agentLoop as unknown as Mock;
const queued = (taskId: string) => ({ taskId, addedAt: "2026-11-23T00:00:00.000Z" });
const queueIds = async () => (await readRunQueue(henchDir)).map((i) => i.taskId);
const ranIds = () => mockedAgentLoop.mock.calls.map((c) => (c[0] as { taskId: string }).taskId);
const output = () => log.mock.calls.map((c) => c.map(String).join(" ")).join("\n").replace(/\u001b\[[0-9;]*m/g, "");

beforeEach(async () => {
  ({ projectDir, henchDir, rexDir } = await setupProjectDir("hench-queue-only-"));
  await (await resolveStore(rexDir)).saveDocument(DOC as never);
  const config = await loadConfig(henchDir);
  await saveConfig(henchDir, { ...config, provider: "api", loopPauseMs: 0 });
  commitGitFixtureBaseline(projectDir);

  mockedAgentLoop.mockReset();
  // Each run completes its task in the PRD, as a real run's completion does.
  mockedAgentLoop.mockImplementation(async (opts: { taskId: string }) => {
    const store = await resolveStore(rexDir);
    await store.updateItem(opts.taskId, { status: "completed" });
    return {
      run: {
        id: `run-${mockedAgentLoop.mock.calls.length}`,
        taskId: opts.taskId,
        taskTitle: opts.taskId,
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        status: "completed",
        turns: 1,
        tokenUsage: { input: 10, output: 5 },
        toolCalls: [],
        commits: [],
        uncommittedPaths: [],
        model: "test-model",
      },
    };
  });
  log = vi.spyOn(console, "log").mockImplementation(() => {}) as unknown as Mock;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupProjectDir(projectDir);
});

describe("ndx work --queue-only", () => {
  it("takes the explicit first task off a one-item queue as it starts", async () => {
    await writeRunQueue(henchDir, [queued("t-a")]);

    await cmdRun(projectDir, { auto: "true", task: "t-a", "queue-only": "true", "allow-dirty": "true" });

    expect(ranIds()).toEqual(["t-a"]);
    expect(await queueIds()).toEqual([]);
  });

  it("without --queue-only an explicit task leaves the queue alone, as before", async () => {
    await writeRunQueue(henchDir, [queued("t-a")]);

    await cmdRun(projectDir, { auto: "true", task: "t-a", "allow-dirty": "true" });

    expect(await queueIds()).toEqual(["t-a"]);
  });

  it("runs the queue in order and nothing else, ending when it is empty", async () => {
    await writeRunQueue(henchDir, [queued("t-a"), queued("t-b")]);

    // One iteration more than the queue holds: the spare must not reach rex's pick.
    await cmdRun(projectDir, { auto: "true", task: "t-a", "queue-only": "true", iterations: "3", "allow-dirty": "true" });

    expect(ranIds()).toEqual(["t-a", "t-b"]);
    expect(await queueIds()).toEqual([]);
    expect(output()).toContain("Run queue: the queue is empty. --queue-only runs nothing else.");
  });

  it("never starts unqueued work when the next queued item cannot run, and keeps that item queued", async () => {
    await writeRunQueue(henchDir, [queued("t-a"), queued("t-deferred")]);

    await cmdRun(projectDir, { auto: "true", task: "t-a", "queue-only": "true", iterations: "2", "allow-dirty": "true" });

    expect(ranIds()).toEqual(["t-a"]);
    expect(ranIds()).not.toContain("t-unqueued");
    expect(await queueIds()).toEqual(["t-deferred"]);
    expect(output()).toContain("none of the 1 queued item can run now");
  });

  // The dashboard's resume of a queue run paused for an update with one task
  // left: no --task, no --iterations, still --queue-only.
  it("a resumed single run takes from the queue, and runs nothing when no queued item can run", async () => {
    await writeRunQueue(henchDir, [queued("t-b")]);
    await cmdRun(projectDir, { auto: "true", "queue-only": "true", "allow-dirty": "true" });
    expect(ranIds()).toEqual(["t-b"]);

    mockedAgentLoop.mockClear();
    await writeRunQueue(henchDir, [queued("t-deferred")]);
    await cmdRun(projectDir, { auto: "true", "queue-only": "true", "allow-dirty": "true" });
    expect(ranIds()).toEqual([]);
    expect(await queueIds()).toEqual(["t-deferred"]);
    expect(output()).toContain("none of the 1 queued item can run now");
  });

  it("the same queue without --queue-only falls back to rex's own pick", async () => {
    await writeRunQueue(henchDir, [queued("t-a"), queued("t-deferred")]);

    await cmdRun(projectDir, { auto: "true", task: "t-a", iterations: "2", "allow-dirty": "true" });

    expect(ranIds()).toEqual(["t-a", "t-unqueued"]);
  });
});

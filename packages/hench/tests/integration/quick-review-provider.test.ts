/**
 * `--quick-review` is allowed or refused on the provider the *task* resolves
 * to, and `--resolve` gives the answer the run gives.
 *
 * Drives the real `cmdRun` with both agent loops stubbed: a refused task must
 * reach neither, hold no claim, keep its status and leave no run record.
 *
 * @see packages/hench/src/cli/commands/run.ts — `runOne`, `refuseQuickReviewForNamedTask`
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { resolveStore } from "../../src/prd/rex-gateway.js";
import { TaskClaims } from "../../src/process/task-claims.js";
import { listRuns } from "../../src/store/runs.js";
import { readRunQueue, writeRunQueue } from "../../src/queue/run-queue.js";
import { cleanupProjectDir, commitGitFixtureBaseline, setupProjectDir } from "../helpers/index.js";

type Provider = "cli" | "api";

/** Each call into a stubbed loop: which one, for which task, and its quick review. */
const calls: Array<{ loop: Provider; taskId: string; quickReview: unknown }> = [];

async function stub(loop: Provider, opts: Record<string, unknown>): Promise<{ run: unknown }> {
  const taskId = opts.taskId as string;
  calls.push({ loop, taskId, quickReview: opts.quickReview });
  await (opts.store as Awaited<ReturnType<typeof resolveStore>>).updateItem(taskId, { status: "completed" });
  return {
    run: {
      id: `run-${calls.length}`,
      taskId,
      taskTitle: taskId,
      startedAt: new Date().toISOString(),
      status: "completed",
      turns: 1,
      tokenUsage: { input: 0, output: 0 },
      turnTokenUsage: [],
      toolCalls: [],
      model: "",
    },
  };
}

vi.mock("../../src/agent/lifecycle/cli-loop.js", () => ({
  cliLoop: (opts: Record<string, unknown>) => stub("cli", opts),
}));
vi.mock("../../src/agent/lifecycle/loop.js", () => ({
  agentLoop: (opts: Record<string, unknown>) => stub("api", opts),
}));
vi.mock("../../src/quota/index.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/quota/index.js")>()),
  checkQuotaRemaining: vi.fn(async () => []),
}));

const { cmdRun } = await import("../../src/cli/commands/run.js");
const { resolveRun } = await import("../../src/cli/commands/run-resolve.js");

const REFUSED = /--quick-review requires the CLI provider/;

let projectDir: string;
let henchDir: string;
let rexDir: string;

/** A project on `project`, with tasks t-one and t-two saving the given providers. */
async function setup(project: Provider, saved: Array<Provider | undefined>, status = "pending"): Promise<void> {
  ({ projectDir, henchDir, rexDir } = await setupProjectDir("hench-quick-review-provider-"));
  const children = ["t-one", "t-two"].slice(0, saved.length).map((id, i) => ({
    id,
    title: id,
    level: "task",
    status,
    priority: i === 0 ? "high" : "medium",
    ...(saved[i] ? { run: { provider: saved[i] } } : {}),
  }));
  await (await resolveStore(rexDir)).saveDocument({
    schema: "rex/v1",
    title: "Quick review provider",
    items: [{ id: "epic-1", title: "Epic", level: "epic", status: "pending", children }],
  } as never);
  const configPath = join(henchDir, "config.json");
  const config = JSON.parse(await readFile(configPath, "utf-8")) as Record<string, unknown>;
  await writeFile(configPath, JSON.stringify({ ...config, provider: project, loopPauseMs: 0 }), "utf-8");
  await writeFile(join(projectDir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "claude" } }), "utf-8");
  // cli_path is machine-local: a shared one applies only once the repository is trusted.
  await writeFile(
    join(projectDir, ".n-dx.local.json"),
    JSON.stringify({ llm: { claude: { cli_path: process.execPath } } }),
    "utf-8",
  );
  await writeFile(join(projectDir, ".gitignore"), ".n-dx.local.json\n", "utf-8");
  commitGitFixtureBaseline(projectDir);
}

const statusOf = async (id: string) => (await (await resolveStore(rexDir)).getItem(id))?.status;

async function previewRefuses(flags: Record<string, string>): Promise<boolean> {
  const { refusals } = await resolveRun(projectDir, flags);
  return refusals.some((r) => REFUSED.test(r.message));
}

const spyOnClaim = () => vi.spyOn(TaskClaims.prototype, "claim");
let claim: ReturnType<typeof spyOnClaim>;
/** Tasks claimed for real: a read-only instance only asks who holds one. */
const claimed = () => claim.mock.calls.flatMap(([id], i) => (claim.mock.contexts[i].readOnly ? [] : [id]));

beforeEach(() => {
  calls.length = 0;
  claim = spyOnClaim();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupProjectDir(projectDir);
});

/** Nothing the refused run could have left behind. */
async function expectUntouched(id: string, status = "pending"): Promise<void> {
  expect(calls.map((c) => c.taskId)).not.toContain(id);
  expect(claimed()).not.toContain(id);
  expect(await statusOf(id)).toBe(status);
  expect(await listRuns(henchDir)).toEqual([]);
}

describe("--quick-review follows the task's own provider", () => {
  it("runs a task saved with the CLI provider in an API project, as --resolve says", async () => {
    await setup("api", ["cli"]);
    const flags = { task: "t-one", auto: "true", "quick-review": "true" };

    expect(await previewRefuses(flags)).toBe(false);
    await cmdRun(projectDir, flags);

    expect(calls).toEqual([{ loop: "cli", taskId: "t-one", quickReview: { reviews: 3 } }]);
    expect(claimed()).toContain("t-one");
  });

  it("refuses a task saved with the API provider in a CLI project, as --resolve says", async () => {
    await setup("cli", ["api"]);
    const flags = { task: "t-one", auto: "true", "quick-review": "true" };

    expect(await previewRefuses(flags)).toBe(true);
    await expect(cmdRun(projectDir, flags)).rejects.toThrow(REFUSED);

    await expectUntouched("t-one");
  });

  it("refuses --provider=api at once, whatever the task saved", async () => {
    await setup("cli", ["cli"]);
    const flags = { task: "t-one", auto: "true", provider: "api", "quick-review": "true" };

    expect(await previewRefuses(flags)).toBe(true);
    await expect(cmdRun(projectDir, flags)).rejects.toThrow(REFUSED);

    await expectUntouched("t-one");
  });

  it("refuses before --reset-deferred returns the named task to pending", async () => {
    await setup("api", [undefined], "deferred");

    await expect(
      cmdRun(projectDir, { task: "t-one", auto: "true", "reset-deferred": "true", "quick-review": "true" }),
    ).rejects.toThrow(REFUSED);

    await expectUntouched("t-one", "deferred");
  });
});

describe("a multi-task run ends on the refusal", () => {
  it.each([
    ["--loop", { loop: "true" }],
    ["--iterations", { auto: "true", iterations: "3" }],
    ["--epic-by-epic", { "epic-by-epic": "true" }],
    ["--auto", { auto: "true" }],
  ])("%s stops at the first task on the API provider and tries no other", async (_mode, mode) => {
    await setup("api", [undefined, "cli"]);

    await expect(cmdRun(projectDir, { ...mode, "quick-review": "true" })).rejects.toThrow(REFUSED);

    expect(calls).toEqual([]);
    await expectUntouched("t-one");
    await expectUntouched("t-two");
  });

  it("runs the CLI tasks before it", async () => {
    await setup("api", ["cli", undefined]);

    await expect(cmdRun(projectDir, { loop: "true", "allow-dirty": "true", "quick-review": "true" })).rejects.toThrow(REFUSED);

    expect(calls.map((c) => c.taskId)).toEqual(["t-one"]);
    await expectUntouched("t-two");
  });

  it("does not pass over a refused task on the run queue, and keeps it queued", async () => {
    await setup("api", [undefined, "cli"]);
    await writeRunQueue(henchDir, ["t-one", "t-two"].map((taskId) => ({ taskId, addedAt: "2026-12-31T00:00:00.000Z" })));

    await expect(
      cmdRun(projectDir, { auto: "true", "allow-dirty": "true", "quick-review": "true" }),
    ).rejects.toThrow(REFUSED);

    expect(calls).toEqual([]);
    await expectUntouched("t-one");
    expect((await readRunQueue(henchDir)).map((i) => i.taskId)).toEqual(["t-one", "t-two"]);
  });
});

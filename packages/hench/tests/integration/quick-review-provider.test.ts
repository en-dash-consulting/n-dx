/**
 * `--quick-review` is allowed or refused on the provider the *task* resolves
 * to, and `--resolve` gives the answer the run gives.
 *
 * Drives the real `cmdRun` with both agent loops stubbed: a refused task must
 * reach neither, hold no claim, keep its status and leave no run record.
 *
 * @see packages/hench/src/cli/commands/run.ts — `runOne`, `refuseQuickReviewForFirstTask`
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openClaimsStore, resolveStore } from "../../src/prd/rex-gateway.js";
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

// Who `--mine` is.
vi.mock("../../src/prd/rex-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/prd/rex-gateway.js")>()),
  resolveActor: async () => "me",
}));

const { cmdRun } = await import("../../src/cli/commands/run.js");
const { resolveRun } = await import("../../src/cli/commands/run-resolve.js");

const REFUSED = /--quick-review requires the CLI provider/;

let projectDir: string;
let henchDir: string;
let rexDir: string;
/** HEAD after {@link setup}. */
let baseline: string;

const head = () => execFileSync("git", ["rev-parse", "HEAD"], { cwd: projectDir, encoding: "utf-8" }).trim();
const queue = (...ids: string[]) =>
  writeRunQueue(henchDir, ids.map((taskId) => ({ taskId, addedAt: "2026-12-31T00:00:00.000Z" })));
const queuedIds = async () => (await readRunQueue(henchDir)).map((i) => i.taskId);

/**
 * A project on `project`, with tasks t-one and t-two saving the given
 * providers. `fields` adds to each task; `split` puts t-two in an epic of its own.
 */
async function setup(
  project: Provider,
  saved: Array<Provider | undefined>,
  status = "pending",
  { fields = [], split = false }: { fields?: object[]; split?: boolean } = {},
): Promise<void> {
  ({ projectDir, henchDir, rexDir } = await setupProjectDir("hench-quick-review-provider-"));
  const children = ["t-one", "t-two"].slice(0, saved.length).map((id, i) => ({
    id,
    title: id,
    level: "task",
    status,
    priority: i === 0 ? "high" : "medium",
    ...(saved[i] ? { run: { provider: saved[i] } } : {}),
    ...fields[i],
  }));
  const epic = (n: number, tasks: object[]) =>
    ({ id: `epic-${n}`, title: `Epic ${n}`, level: "epic", status: "pending", children: tasks });
  await (await resolveStore(rexDir)).saveDocument({
    schema: "rex/v1",
    title: "Quick review provider",
    items: split ? children.map((task, i) => epic(i + 1, [task])) : [epic(1, children)],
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
  baseline = commitGitFixtureBaseline(projectDir);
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
    await queue("t-one", "t-two");

    await expect(
      cmdRun(projectDir, { auto: "true", "allow-dirty": "true", "quick-review": "true" }),
    ).rejects.toThrow(REFUSED);

    expect(calls).toEqual([]);
    await expectUntouched("t-one");
    expect(await queuedIds()).toEqual(["t-one", "t-two"]);
  });
});

describe("the first task is checked before --reset-deferred writes", () => {
  const RESET = { "allow-dirty": "true", "reset-deferred": "true", "quick-review": "true" };
  const AUTO = { ...RESET, auto: "true" };

  /** Hold `id` from a second worktree, as a run there would. */
  async function claimElsewhere(id: string): Promise<void> {
    const root = `${projectDir}-other`;
    const claims = new TaskClaims(openClaimsStore(projectDir), { worktreeRoot: root, pid: process.pid });
    expect(await claims.claim(id)).toBeNull();
    claim.mockClear();
  }

  it.each([
    ["--loop", { loop: "true" }],
    ["--iterations", { auto: "true", iterations: "3" }],
    ["--epic-by-epic", { "epic-by-epic": "true" }],
    ["--auto", { auto: "true" }],
  ])("%s leaves statuses, HEAD, the queue and the claims as they were", async (_mode, mode) => {
    await setup("api", [undefined, "cli"], "deferred");
    await queue("t-one", "t-two");

    await expect(cmdRun(projectDir, { ...RESET, ...mode })).rejects.toThrow(REFUSED);

    await expectUntouched("t-one", "deferred");
    await expectUntouched("t-two", "deferred");
    expect(head()).toBe(baseline);
    expect(await queuedIds()).toEqual(["t-one", "t-two"]);
  });

  it("runs a task saved on the CLI provider in an API project after its reset", async () => {
    await setup("api", ["cli"], "deferred");

    await cmdRun(projectDir, AUTO);

    expect(calls).toEqual([{ loop: "cli", taskId: "t-one", quickReview: { reviews: 3 } }]);
    expect(head()).not.toBe(baseline);
  });

  it("checks the queued task, not the one rex would pick, and announces it once", async () => {
    await setup("api", [undefined, "cli"], "deferred");
    await queue("t-two");

    await cmdRun(projectDir, AUTO);

    expect(calls.map((c) => c.taskId)).toEqual(["t-two"]);
    const lines = vi.mocked(console.log).mock.calls.map((c) => c.join(" "));
    expect(lines.filter((l) => l.includes("Run queue: running t-two"))).toHaveLength(1);
  });

  it.each([
    ["--tags", { tags: "pick" }, { fields: [{}, { tags: ["pick"] }] }],
    ["--mine", { mine: "true" }, { fields: [{}, { assignee: "me" }] }],
    ["--epic", { epic: "epic-2" }, { split: true }],
  ])("checks the task %s selects", async (_name, filter, shape) => {
    await setup("api", [undefined, "cli"], "deferred", shape);

    await cmdRun(projectDir, { ...AUTO, ...filter });

    expect(calls.map((c) => c.taskId)).toEqual(["t-two"]);
  });

  it("--epic-by-epic checks the first epic that has work", async () => {
    await setup("api", ["cli", undefined], "deferred", { fields: [{ status: "blocked" }], split: true });

    await expect(cmdRun(projectDir, { ...RESET, "epic-by-epic": "true" })).rejects.toThrow(REFUSED);

    await expectUntouched("t-two", "deferred");
    expect(head()).toBe(baseline);
  });

  it.each([
    ["rex's pick", []],
    ["the queue", ["t-one", "t-two"]],
  ])("passes over a task another worktree holds: %s", async (_name, ids) => {
    await setup("api", [undefined, "cli"], "deferred");
    if (ids.length > 0) await queue(...ids);
    await claimElsewhere("t-one");

    await cmdRun(projectDir, AUTO);

    expect(calls.map((c) => c.taskId)).toEqual(["t-two"]);
  });

  it("leaves a run that finds no task to say so itself", async () => {
    await setup("api", [undefined], "blocked");

    await expect(cmdRun(projectDir, AUTO)).rejects.toThrow("No actionable tasks found in PRD");
  });
});

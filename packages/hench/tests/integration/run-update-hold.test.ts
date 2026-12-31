/**
 * A dashboard loop stops between tasks while the hub holds new work for an
 * update, and a run from a terminal does not.
 *
 * Drives the real `cmdRun` over a real fixture with the agent loops stubbed.
 * The stub takes the hold while the first task is running, which is the case
 * that matters: the task in flight finishes, no other starts, and the process
 * ends cleanly with the outcome file the project server reads back.
 *
 * @see packages/hench/src/process/update-hold.ts
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RUN_OUTCOME_ENV, UPDATE_HOLD_ENV, takeHeldForUpdateOutcome, writeUpdateHold } from "@n-dx/llm-client";
import type { PRDDocument } from "@n-dx/rex";
import { resolveStore } from "../../src/prd/rex-gateway.js";
import type { RunRecord } from "../../src/schema/index.js";
import { cleanupProjectDir, commitGitFixtureBaseline, setupProjectDir } from "../helpers/index.js";
import { removeTempDirSync } from "../../../../tests/temp-dir.mjs";

const ran: string[] = [];
/** Set by a test: the hold file the stub writes while the first task runs. */
let holdDuringFirstTask: string | null = null;
/** What the stubbed agent loop saw of the hold and outcome variables. */
let envSeenByAgent: Array<string | undefined> = [];

async function stub(opts: Record<string, unknown>): Promise<{ run: RunRecord }> {
  const store = opts.store as Awaited<ReturnType<typeof resolveStore>>;
  const taskId = opts.taskId as string;
  ran.push(taskId);
  envSeenByAgent = [process.env[UPDATE_HOLD_ENV], process.env[RUN_OUTCOME_ENV]];
  if (holdDuringFirstTask && ran.length === 1) {
    writeUpdateHold(holdDuringFirstTask, {
      holder: "desktop",
      reason: "update",
      since: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
  }
  const doc = (await store.loadDocument()) as PRDDocument;
  for (const epic of doc.items) {
    for (const child of epic.children ?? []) if (child.id === taskId) child.status = "completed";
  }
  await store.saveDocument(doc);
  return {
    run: {
      id: `run-${ran.length}`,
      taskId,
      taskTitle: taskId,
      startedAt: new Date().toISOString(),
      status: "completed",
      turns: 1,
      tokenUsage: { input: 0, output: 0 },
      turnTokenUsage: [],
      toolCalls: [],
      model: "",
    } as RunRecord,
  };
}

vi.mock("../../src/agent/lifecycle/cli-loop.js", () => ({ cliLoop: (opts: Record<string, unknown>) => stub(opts) }));
vi.mock("../../src/agent/lifecycle/loop.js", () => ({ agentLoop: (opts: Record<string, unknown>) => stub(opts) }));

const { cmdRun } = await import("../../src/cli/commands/run.js");

const DOC = {
  schema: "rex/v1",
  title: "Update hold",
  items: [
    {
      id: "epic-1",
      title: "Epic",
      level: "epic",
      status: "pending",
      children: [
        { id: "t-one", title: "First", level: "task", status: "pending", priority: "high" },
        { id: "t-two", title: "Second", level: "task", status: "pending", priority: "medium" },
        { id: "t-three", title: "Third", level: "task", status: "pending", priority: "low" },
      ],
    },
  ],
};

let projectDir: string;
let home: string;
let holdFile: string;
let outcomeFile: string;
let stdout: string[];

beforeEach(async () => {
  ran.length = 0;
  holdDuringFirstTask = null;
  envSeenByAgent = [];
  process.exitCode = undefined;
  stdout = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => { stdout.push(args.join(" ")); });
  vi.spyOn(console, "error").mockImplementation(() => {});
  home = mkdtempSync(join(tmpdir(), "hench-update-hold-home-"));
  holdFile = join(home, "update-hold.json");
  outcomeFile = join(home, "run-outcome.json");
  let rexDir: string;
  ({ projectDir, rexDir } = await setupProjectDir("hench-update-hold-"));
  await (await resolveStore(rexDir)).saveDocument(DOC as never);
  const { writeFile } = await import("node:fs/promises");
  await writeFile(join(projectDir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "claude" } }), "utf-8");
  await writeFile(join(projectDir, ".n-dx.local.json"), JSON.stringify({ llm: { claude: { cli_path: process.execPath } } }), "utf-8");
  await writeFile(join(projectDir, ".gitignore"), ".n-dx.local.json\n", "utf-8");
  commitGitFixtureBaseline(projectDir);
});

afterEach(async () => {
  vi.restoreAllMocks();
  delete process.env[UPDATE_HOLD_ENV];
  delete process.env[RUN_OUTCOME_ENV];
  process.exitCode = undefined;
  removeTempDirSync(home);
  if (projectDir) await cleanupProjectDir(projectDir);
});

/** The run's held-for-update outcome, read back as the project server reads it. */
function outcome(): { remaining: number | null } | null {
  return takeHeldForUpdateOutcome(outcomeFile);
}

/** Started as a project server starts a dashboard run: given the hold file and a fresh outcome file. */
function asDashboardRun(): void {
  process.env[UPDATE_HOLD_ENV] = holdFile;
  process.env[RUN_OUTCOME_ENV] = outcomeFile;
}

describe("a dashboard run during an update hold", () => {
  it("finishes the task in flight, starts no other, and says how many are left (--iterations)", async () => {
    asDashboardRun();
    holdDuringFirstTask = holdFile;

    await cmdRun(projectDir, { auto: "true", iterations: "3" });

    expect(ran).toEqual(["t-one"]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(outcome()).toEqual({ remaining: 2 });
    expect(stdout.join("\n")).toMatch(/Stopped for an update before the next task: 2 tasks left/);
    // stdout carries the agent's text; the outcome never goes there.
    expect(stdout.join("\n")).not.toContain("held-for-update");
  });

  it("stops a --loop between tasks with no count", async () => {
    asDashboardRun();
    holdDuringFirstTask = holdFile;

    await cmdRun(projectDir, { auto: "true", loop: "true", "loop-pause": "1" });

    expect(ran).toEqual(["t-one"]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(outcome()).toEqual({ remaining: null });
  });

  it("stops --epic-by-epic between tasks", async () => {
    asDashboardRun();
    holdDuringFirstTask = holdFile;

    await cmdRun(projectDir, { auto: "true", "epic-by-epic": "true", "loop-pause": "1" });

    expect(ran).toEqual(["t-one"]);
    expect(process.exitCode ?? 0).toBe(0);
    expect(outcome()).toEqual({ remaining: null });
  });

  it("keeps both variables from the agent and everything else the run spawns", async () => {
    asDashboardRun();

    await cmdRun(projectDir, { auto: "true", iterations: "2" });

    expect(envSeenByAgent).toEqual([undefined, undefined]);
    expect(ran).toEqual(["t-one", "t-two"]);
  });

  it("ignores an expired hold", async () => {
    asDashboardRun();
    writeUpdateHold(holdFile, { holder: "desktop", reason: "", since: "", expiresAt: new Date(Date.now() - 1).toISOString() });

    await cmdRun(projectDir, { auto: "true", iterations: "3" });

    expect(ran).toEqual(["t-one", "t-two", "t-three"]);
    expect(outcome()).toBeNull();
  });
});

describe("a run given no outcome file", () => {
  it("does not stop: its server could not tell the stop from a finished run", async () => {
    process.env[UPDATE_HOLD_ENV] = holdFile;
    holdDuringFirstTask = holdFile;

    await cmdRun(projectDir, { auto: "true", iterations: "3" });

    expect(ran).toEqual(["t-one", "t-two", "t-three"]);
  });
});

describe("a run started from a terminal", () => {
  it("ignores the hold: it was never given the file", async () => {
    holdDuringFirstTask = holdFile;

    await cmdRun(projectDir, { auto: "true", iterations: "3" });

    expect(ran).toEqual(["t-one", "t-two", "t-three"]);
    expect(outcome()).toBeNull();
  });
});

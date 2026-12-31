import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanupProjectDir } from "../helpers/index.js";
import {
  createScriptedClaudeCli,
  setupScriptedProject,
  initLine,
  toolUseLine,
  resultLine,
  type ScriptedClaudeCli,
  type ScriptedTurn,
} from "../helpers/scripted-claude-cli.js";
import { loadConfig } from "../../src/store/config.js";

/**
 * The quick review step inside a real `cliLoop`: after the task validates, the
 * configured number of reviewers are called, each with the brief and the
 * diff, and what they report lands on the run. The task completes whatever
 * the reviewers do.
 */

const WORK_SESSION = "sess-work-quick";

describe("cliLoop — quick review", () => {
  let projectDir: string;
  let henchDir: string;
  let rexDir: string;
  let cli: ScriptedClaudeCli;

  beforeEach(async () => {
    vi.resetModules();
    ({ projectDir, henchDir, rexDir } = await setupScriptedProject("hench-quick-review-"));
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    cli = createScriptedClaudeCli(actual.spawn);
    vi.doMock("node:child_process", () => ({ ...actual, spawn: cli.spawn }));
  });

  afterEach(async () => {
    vi.doUnmock("node:child_process");
    vi.restoreAllMocks();
    await cleanupProjectDir(projectDir);
  });

  /**
   * The work session adds a file and its test and commits them, as the
   * scripted project's agent does (`autoCommit`). The reviewers' diff is
   * against the commit the run started at, so it still holds both.
   */
  const workWritesNewFile: ScriptedTurn = () => {
    writeFileSync(join(projectDir, "feature.ts"), "export const feature = 'quick';\n", "utf-8");
    mkdirSync(join(projectDir, "tests"), { recursive: true });
    writeFileSync(join(projectDir, "tests", "feature.test.ts"), "TEST BODY\n", "utf-8");
    execFileSync("git", ["add", "feature.ts", "tests/feature.test.ts"], { cwd: projectDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "feat: the feature"], { cwd: projectDir, stdio: "ignore" });
    return {
      lines: [
        initLine(WORK_SESSION),
        toolUseLine(WORK_SESSION, "Bash", { command: "git commit -m 'feat: the feature'" }),
        resultLine(WORK_SESSION, "Committed."),
      ],
    };
  };

  const reviewerSays = (text: string): ScriptedTurn => () => ({
    lines: [{ type: "result", result: text, usage: { input_tokens: 50, output_tokens: 5 } }],
  });
  const reviewerFails: ScriptedTurn = () => ({ lines: [], code: 1 });

  const FINDINGS = JSON.stringify({
    findings: [{ title: "feature is a string", location: "feature.ts", severity: "medium", verdict: "should-fix",
      scenario: "count(feature) -> NaN", expected: "a number" }],
    summary: "attacked feature.ts",
  });

  async function runLoop(extra: Record<string, unknown> = {}) {
    const { createStore } = await import("@n-dx/rex/dist/store/index.js");
    const { cliLoop } = await import("../../src/agent/lifecycle/cli-loop.js");
    const config = await loadConfig(henchDir);
    return cliLoop({
      config,
      store: createStore("file", rexDir),
      projectDir,
      henchDir,
      taskId: "task-1",
      autonomous: true,
      yes: true,
      ...extra,
    });
  }

  it("calls the configured reviewers with no tools, the brief and the diff, and records what they found", async () => {
    cli.script(workWritesNewFile, reviewerSays(FINDINGS), reviewerSays("no JSON here"), reviewerSays(FINDINGS));

    const { run } = await runLoop({ quickReview: { reviews: 3 } });

    expect(cli.invocations).toHaveLength(4);
    const reviewers = cli.invocations.slice(1);
    for (const call of reviewers) {
      expect(call.args).toEqual(expect.arrayContaining(["--tools", "", "--strict-mcp-config", "--setting-sources=", "--disable-slash-commands"]));
      expect(call.args).not.toContain("--resume");
      expect(call.stdin).toContain("## Task: Scripted task");
      expect(call.stdin).toContain("+export const feature = 'quick';");
      expect(call.stdin).toContain("- tests/feature.test.ts");
      expect(call.stdin).not.toContain("TEST BODY");
    }
    expect(run.status).toBe("completed");
    expect(run.quickReview).toMatchObject({ reviews: 3, usable: 2 });
    expect(run.quickReview!.notRun).toBeUndefined();
    expect(run.quickReview!.findings.map((f) => f.outcome)).toEqual(["deferred", "deferred"]);
    // Which reviewer drew the unreadable reply depends on which prompt reached
    // the scripted CLI first: the calls run at the same time.
    expect(run.quickReview!.failures).toEqual([expect.stringMatching(/^reviewer [123]: the reply held no usable report/)]);
  });

  it("completes the task and records that the quick review did not run when every reviewer fails", async () => {
    cli.script(workWritesNewFile, reviewerFails, reviewerFails);

    const { run } = await runLoop({ quickReview: { reviews: 2 } });

    expect(run.status).toBe("completed");
    expect(run.quickReview?.notRun).toMatch(/none of the 2 reviewer\(s\) returned a usable report/);
    expect(run.quickReview?.failures).toHaveLength(2);
  });

  it("starts no reviewer when quick review is off", async () => {
    cli.script(workWritesNewFile);

    const { run } = await runLoop();

    expect(cli.invocations).toHaveLength(1);
    expect(run.error).toBeUndefined();
    expect(run.status).toBe("completed");
    expect(run.quickReview).toBeUndefined();
  });
});

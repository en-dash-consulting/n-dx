import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
import { loadConfig, saveConfig } from "../../src/store/config.js";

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

  /** The answer file the fix session's system prompt names. */
  const answerPathOf = (call: { args: string[]; stdin: string }): string => {
    const match = /to (\S+-quick-fix\.json), and answer/.exec([...call.args, call.stdin].join("\n"));
    if (!match) throw new Error("the fix session's prompt names no answer file");
    return match[1]!;
  };
  const FIX_SESSION = "sess-quick-fix";
  /** A fix session that edits `edits` and answers `results`, in the file and as its last message. */
  const fixSession = (results: object[], edits: Record<string, string> = {}): ScriptedTurn => (call) => {
    for (const [path, content] of Object.entries(edits)) writeFileSync(join(projectDir, path), content, "utf-8");
    const answer = JSON.stringify({ results });
    writeFileSync(answerPathOf(call), answer, "utf-8");
    return {
      lines: [
        initLine(FIX_SESSION),
        { ...resultLine(FIX_SESSION, answer), usage: { input_tokens: 700, output_tokens: 70 } },
      ],
    };
  };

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
    cli.script(
      workWritesNewFile, reviewerSays(FINDINGS), reviewerSays("no JSON here"), reviewerSays(FINDINGS),
      fixSession([{ n: 1, action: "skipped", reason: "a string is intended" }]),
    );

    const { run } = await runLoop({ quickReview: { reviews: 3 } });

    expect(cli.invocations).toHaveLength(5);
    const reviewers = cli.invocations.slice(1, 4);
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
    // Finding 2 is the other reviewer's copy of finding 1; the answer left it out.
    expect(run.quickReview!.findings.map((f) => f.outcome)).toEqual(["dropped", "deferred"]);
    // Which reviewer drew the unreadable reply depends on which prompt reached
    // the scripted CLI first: the calls run at the same time.
    expect(run.quickReview!.failures).toEqual([expect.stringMatching(/^reviewer [123]: the reply held no usable report/)]);
  });

  it("writes the findings beside the review reports and charges the reviewers to the run at the review model", async () => {
    cli.script(workWritesNewFile, reviewerSays(FINDINGS), reviewerSays(FINDINGS), fixSession([]));

    const { run } = await runLoop({ quickReview: { reviews: 2 } });
    const quick = run.quickReview!;

    // The full findings, at .hench/reviews/<run-id>-quick.json.
    expect(quick.reportPath).toBe(join(henchDir, "reviews", `${run.id}-quick.json`));
    const report = JSON.parse(readFileSync(quick.reportPath!, "utf-8"));
    expect(report.findings).toEqual(quick.findings);
    expect(quick.findings.map((f) => f.id)).toEqual(["q1", "q2"]);
    expect(quick.reviewersByFile).toEqual({ "feature.ts": 2 });
    expect(quick.reviewersByTitle).toEqual({ "feature is a string": 2 });

    // The step's share, and one turn per call on the review model.
    expect(quick.spend).toEqual({ turns: 2, input: 100, output: 10, cacheCreationInput: 0, cacheReadInput: 0 });
    expect(quick.costUsd).toBeGreaterThan(0);
    expect(quick.durationMs).toBeGreaterThanOrEqual(0);
    const quickTurns = run.turnTokenUsage!.filter((t) => t.model === quick.model);
    expect(quickTurns.map((t) => [t.input, t.output])).toEqual([[50, 5], [50, 5]]);

    // What `ndx usage` reads back from the saved run.
    const { extractHenchTokenEvents } = await import("@n-dx/rex/dist/core/token-usage.js");
    const events = (await extractHenchTokenEvents(projectDir)).filter((e) => e.model === quick.model);
    expect(events.reduce((sum, e) => sum + e.outputTokens, 0)).toBe(10);
  });

  it("completes the task and records that the quick review did not run when every reviewer fails", async () => {
    cli.script(workWritesNewFile, reviewerFails, reviewerFails);

    const { run } = await runLoop({ quickReview: { reviews: 2 } });

    expect(run.status).toBe("completed");
    expect(run.quickReview?.notRun).toMatch(/none of the 2 reviewer\(s\) returned a usable report/);
    expect(run.quickReview?.failures).toHaveLength(2);
  });

  it("gives a fresh executor session the findings and commits its fix with the run's trailers when the work was committed", async () => {
    cli.script(
      workWritesNewFile, reviewerSays(FINDINGS), reviewerSays(FINDINGS),
      fixSession(
        [{ n: 1, action: "fixed", reason: "feature is now a number" }, { n: 2, action: "fixed", reason: "same problem" }],
        { "feature.ts": "export const feature = 1;\n" },
      ),
    );

    const { run } = await runLoop({ quickReview: { reviews: 2 } });
    const quick = run.quickReview!;

    // A fresh session (no resume) of the executor's tools, given only the numbered findings.
    const fixCall = cli.invocations[3]!;
    expect(fixCall.args).not.toContain("--resume");
    expect(fixCall.args).not.toContain("--tools");
    expect([...fixCall.args, fixCall.stdin].join("\n")).toContain("You are the engineer who wrote this change.");
    expect(fixCall.stdin).toContain("1. [medium/should-fix] feature is a string");
    expect(fixCall.stdin).toContain("2. [medium/should-fix] feature is a string");
    expect(fixCall.stdin).not.toContain("## Task:");

    expect(run.status).toBe("completed");
    expect(quick.findings.map((f) => [f.outcome, f.reason])).toEqual([
      ["fixed", "feature is now a number"],
      ["fixed", "same problem"],
    ]);
    expect(quick.fix).toMatchObject({ vendor: "claude", changedFiles: ["feature.ts"], findings: ["q1", "q2"] });
    expect(quick.fix!.answerPath).toBe(join(henchDir, "reviews", `${run.id}-quick-fix.json`));

    // Committed on its own, with the run's trailers, and nothing left behind.
    expect(quick.fix!.commit).toMatch(/^[0-9a-f]{40}$/);
    const message = execFileSync("git", ["log", "-1", "--format=%B", quick.fix!.commit!], { cwd: projectDir, encoding: "utf-8" });
    expect(message).toContain(`fix(review): apply quick review fixes (run ${run.id})`);
    expect(message).toContain("N-DX: quick review fix (task task-1)");
    expect(message).toContain("N-DX-Item: task-1");
    const committed = execFileSync("git", ["show", "--name-only", "--format=", quick.fix!.commit!], { cwd: projectDir, encoding: "utf-8" });
    expect(committed.trim().split("\n")).toEqual(["feature.ts"]);
    const dirty = execFileSync("git", ["status", "--porcelain", "--", "feature.ts"], { cwd: projectDir, encoding: "utf-8" });
    expect(dirty).toBe("");

    // Its tokens are on the run at the executor's model, and in the step's cost.
    expect(quick.fix!.spend).toMatchObject({ input: 700, output: 70 });
    expect(quick.fix!.costUsd).toBeGreaterThan(0);
    expect(quick.costUsd).toBeGreaterThan(quick.fix!.costUsd!);
    expect(run.turnTokenUsage!.some((t) => t.input === 700 && t.output === 70 && t.model === quick.fix!.model)).toBe(true);
  });

  it("puts the fix in the task's own commit when the work was not committed yet", async () => {
    const config = await loadConfig(henchDir);
    await saveConfig(henchDir, { ...config, autoCommit: false });
    execFileSync("git", ["commit", "-qam", "test: commit-prompt path"], { cwd: projectDir, stdio: "ignore" });
    const workLeavesItUncommitted: ScriptedTurn = () => {
      writeFileSync(join(projectDir, "feature.ts"), "export const feature = 'quick';\n", "utf-8");
      writeFileSync(join(projectDir, ".hench-commit-msg.txt"), "feat: the feature\n", "utf-8");
      return { lines: [initLine(WORK_SESSION), resultLine(WORK_SESSION, "Done.")] };
    };
    cli.script(
      workLeavesItUncommitted, reviewerSays(FINDINGS),
      fixSession([{ n: 1, action: "fixed", reason: "r" }], { "feature.ts": "export const feature = 1;\n" }),
    );

    const { run } = await runLoop({ quickReview: { reviews: 1 } });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(run.quickReview!.fix).toMatchObject({ changedFiles: ["feature.ts"] });
    expect(run.quickReview!.fix!.commit).toBeUndefined();
    const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
    expect(git("log", "-1", "--format=%s")).toMatch(/^feat: the feature/);
    expect(git("show", "HEAD:feature.ts")).toBe("export const feature = 1;\n");
    expect(git("status", "--porcelain", "--", "feature.ts")).toBe("");
  });

  it("completes the task and defers the findings when the fix session cannot run", async () => {
    // No turn scripted for the fix: the CLI exits 1 with nothing changed.
    cli.script(workWritesNewFile, reviewerSays(FINDINGS));

    const { run } = await runLoop({ quickReview: { reviews: 1 } });

    expect(run.status).toBe("completed");
    expect(run.quickReview!.findings[0]).toMatchObject({ outcome: "deferred" });
    expect(run.quickReview!.findings[0]!.reason).toMatch(/^the fix session's answer could not be read/);
    expect(run.quickReview!.fix).toMatchObject({ changedFiles: [] });
    expect(run.quickReview!.fix!.commit).toBeUndefined();
  });

  it("never commits a file that was dirty before the run, even when the fix changed it", async () => {
    writeFileSync(join(projectDir, "notes.md"), "the operator's notes\n", "utf-8");
    cli.script(
      workWritesNewFile, reviewerSays(FINDINGS),
      fixSession([{ n: 1, action: "fixed", reason: "r" }], {
        "feature.ts": "export const feature = 1;\n",
        "notes.md": "the operator's notes, edited by the fix\n",
      }),
    );

    const { run } = await runLoop({ quickReview: { reviews: 1 }, allowDirty: true });
    const fix = run.quickReview!.fix!;

    expect(fix.changedFiles).toEqual(["feature.ts"]);
    expect(fix.preRunDirtyFiles).toEqual(["notes.md"]);
    // The operator's file is neither staged nor in any commit. (The
    // uncommitted-work gate then refuses the run for that leftover dirt, as it
    // does for any pre-run dirt, fix or no fix.)
    const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
    expect(git("log", "--all", "--format=%H", "--", "notes.md")).toBe("");
    expect(git("status", "--porcelain", "--", "notes.md")).toBe("?? notes.md\n");
    expect(run.error ?? "").not.toMatch(/feature\.ts/);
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

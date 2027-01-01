import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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
  /** Which git calls fail. */
  let gitFails: (args: readonly string[]) => boolean;

  beforeEach(async () => {
    vi.resetModules();
    ({ projectDir, henchDir, rexDir } = await setupScriptedProject("hench-quick-review-"));
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    cli = createScriptedClaudeCli(actual.spawn);
    gitFails = () => false;
    const fate = (command: string, args: string[] = []): string[] =>
      command === "git" && gitFails(args) ? ["--no-such-option"] : args;
    vi.doMock("node:child_process", () => ({
      ...actual,
      spawn: (command: string, args?: string[], opts?: unknown) => cli.spawn(command, fate(command, args), opts),
      execFile: (command: string, args: string[], ...rest: unknown[]) =>
        (actual.execFile as (...all: unknown[]) => unknown)(command, fate(command, args), ...rest),
    }));
  });

  afterEach(async () => {
    vi.doUnmock("node:child_process");
    vi.restoreAllMocks();
    await cleanupProjectDir(projectDir);
  });

  const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, stdio: "ignore" });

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

  it("names the operator's files from before the run, both names of a rename, without their contents", async () => {
    writeFileSync(join(projectDir, "mine.ts"), "export const mine = 1;\n", "utf-8");
    writeFileSync(join(projectDir, "old.ts"), "export const kept = 1;\nexport const moved = 2;\n", "utf-8");
    git("add", "mine.ts", "old.ts");
    git("commit", "-m", "chore: operator files");
    writeFileSync(join(projectDir, "mine.ts"), "export const mine = 'OPERATOR EDIT';\n", "utf-8");
    git("mv", "old.ts", "new.ts");
    // The run rewrites the renamed file, so git no longer pairs its two names.
    cli.script((...args) => {
      writeFileSync(join(projectDir, "new.ts"), "rewritten by the run, nothing in common\n", "utf-8");
      return workWritesNewFile(...args);
    }, reviewerSays('{"findings":[]}'));

    const { run } = await runLoop({ quickReview: { reviews: 1 } });

    const message = cli.invocations[1]!.stdin;
    expect(message).toContain("+export const feature = 'quick';");
    expect(message).not.toMatch(/OPERATOR EDIT|export const moved|rewritten by the run/);
    expect(run.quickReview!.preRunFiles).toEqual(["mine.ts", "new.ts", "old.ts"]);
  });

  it("shows no file the run added when it moved one of the operator's from before the run", async () => {
    writeFileSync(join(projectDir, "mine.ts"), "export const mine = 'OPERATOR EDIT';\n", "utf-8");
    cli.script((...args) => {
      renameSync(join(projectDir, "mine.ts"), join(projectDir, "moved.ts"));
      return workWritesNewFile(...args);
    });

    const { run } = await runLoop({ quickReview: { reviews: 1 } });

    expect(cli.invocations).toHaveLength(1);
    expect(run.quickReview!.preRunFiles).toEqual(["feature.ts", "moved.ts", "tests/feature.test.ts"]);
    expect(run.quickReview!.notRun).toMatch(/^every changed file may hold changes from before the run/);
  });

  /** The run takes the ignore rule out; the operator's private files were under it. */
  const workDropsIgnoreRule = (after: () => void = () => {}): ScriptedTurn => (...args) => {
    writeFileSync(join(projectDir, ".gitignore"), "# nothing\n", "utf-8");
    after();
    return workWritesNewFile(...args);
  };

  const ignoreBeforeRun = (rule: string): void => {
    writeFileSync(join(projectDir, ".gitignore"), rule, "utf-8");
    git("add", ".gitignore");
    git("commit", "-m", "chore: ignore");
  };

  it.each([["left untracked", false], ["staged and committed by the run", true]])(
    "names a file git ignored before the run without its contents, %s", async (_label, committed) => {
      ignoreBeforeRun("*.log\n");
      writeFileSync(join(projectDir, "local.log"), "PRIVATE LOG\n", "utf-8");
      cli.script(workDropsIgnoreRule(() => {
        if (committed) git("add", ".gitignore", "local.log");
      }), reviewerSays('{"findings":[]}'));

      const { run } = await runLoop({ quickReview: { reviews: 1 } });

      const message = cli.invocations[1]!.stdin;
      expect(message).not.toContain("PRIVATE LOG");
      expect(message).toMatch(/Entries git ignored before the run and shows now[^\n]*\n- local\.log\n/);
      expect(message).toContain("+export const feature = 'quick';");
      expect(run.quickReview!.preRunFiles).toEqual(["local.log"]);
    });

  it("names a folder git ignored before the run once, and shows the run's new file beside it", async () => {
    ignoreBeforeRun("private/\n");
    mkdirSync(join(projectDir, "private"));
    for (const name of ["a.txt", "b.txt"]) writeFileSync(join(projectDir, "private", name), "PRIVATE FILE\n", "utf-8");
    cli.script(workDropsIgnoreRule(), reviewerSays('{"findings":[]}'));

    const { run } = await runLoop({ quickReview: { reviews: 1 } });

    const message = cli.invocations[1]!.stdin;
    expect(message).not.toMatch(/PRIVATE FILE|a\.txt/);
    expect(message).toContain("+export const feature = 'quick';");
    expect(run.quickReview!.preRunFiles).toEqual(["private/"]);
  });

  it.each([
    ["status", (args: readonly string[]) => args.includes("status")],
    ["listing of ignored files", (args: readonly string[]) => args.includes("--ignored=matching")],
  ])("starts no reviewer when git's %s fails before the run", async (_label, fails) => {
    writeFileSync(join(projectDir, "mine.ts"), "export const mine = 1;\n", "utf-8");
    git("add", "mine.ts");
    git("commit", "-m", "chore: operator file");
    writeFileSync(join(projectDir, "mine.ts"), "export const mine = 'OPERATOR EDIT';\n", "utf-8");
    gitFails = fails;
    cli.script((...args) => {
      gitFails = () => false;
      // Left uncommitted, the edit would stop the completion at the uncommitted-work gate.
      git("commit", "-am", "chore: sweep up the operator's edit");
      return workWritesNewFile(...args);
    });

    const { run } = await runLoop({ quickReview: { reviews: 1 } });

    expect(cli.invocations).toHaveLength(1);
    expect(run.quickReview!.notRun).toMatch(/^could not read the working tree before the run: git status .*no-such-option/s);
    expect(run.status).toBe("completed");
  });

  it.each([
    ["which files the task added", "--others"],
    ["where the project is in its repository", "--show-prefix"],
  ])("starts no reviewer when git cannot say %s after the run", async (_label, flag) => {
    // Every other git call works, so the committed change alone could be shown. Nothing is
    // left untracked: the uncommitted-work gate would refuse the completion.
    cli.script((...args) => {
      gitFails = (gitArgs) => gitArgs.includes(flag);
      return workWritesNewFile(...args);
    });

    const { run } = await runLoop({ quickReview: { reviews: 1 } });

    expect(cli.invocations).toHaveLength(1);
    expect(run.status).toBe("completed");
    expect(run.quickReview!.notRun).toMatch(/^could not collect the diff: git .*no-such-option/s);
    const printed = vi.mocked(console.log).mock.calls.flat().join("\n");
    expect(printed).toMatch(/Quick review did not run: could not collect the diff: git .*no-such-option/s);
  });

  it("starts no reviewer when the run left its branch", async () => {
    cli.script((...args) => {
      const turn = workWritesNewFile(...args);
      git("checkout", "-b", "elsewhere");
      return turn;
    });

    const { run } = await runLoop({ quickReview: { reviews: 1 } });

    expect(cli.invocations).toHaveLength(1);
    expect(run.quickReview!.notRun).toMatch(/^the diff would be another checkout's: .*HEAD is now on "elsewhere"/);
  });

  it("writes the findings beside the review reports and charges the reviewers to the run at the review model", async () => {
    cli.script(workWritesNewFile, reviewerSays(FINDINGS), reviewerSays(FINDINGS));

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

  it("starts no reviewer when quick review is off", async () => {
    cli.script(workWritesNewFile);

    const { run } = await runLoop();

    expect(cli.invocations).toHaveLength(1);
    expect(run.error).toBeUndefined();
    expect(run.status).toBe("completed");
    expect(run.quickReview).toBeUndefined();
  });
});

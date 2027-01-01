import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanupProjectDir } from "../helpers/index.js";
import {
  createScriptedClaudeCli,
  setupScriptedProject,
  initLine,
  toolUseLine,
  textLine,
  resultLine,
  type CliInvocation,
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
  /** How many of the next working-tree snapshots git fails. */
  let failSnapshots: number;
  /** Which git calls fail. */
  let gitFails: (args: readonly string[]) => boolean;
  /** Whether the full gate's shell cannot be started. */
  let gateCannotStart: boolean;

  beforeEach(async () => {
    vi.resetModules();
    // The run's environment starts from this process's.
    vi.stubEnv("DISABLE_PROMPT_CACHING", undefined);
    vi.stubEnv("FORCE_PROMPT_CACHING_5M", undefined);
    failSnapshots = 0;
    gateCannotStart = false;
    ({ projectDir, henchDir, rexDir } = await setupScriptedProject("hench-quick-review-"));
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    cli = createScriptedClaudeCli(actual.spawn);
    gitFails = () => false;
    const isSnapshot = (args: string[]): boolean =>
      args[0] === "status" && args.includes("--no-renames") && !args.includes("--ignored=matching");
    const fate = (command: string, args: string[] = []): string[] =>
      command === "git" && (gitFails(args) || (isSnapshot(args) && failSnapshots-- > 0)) ? ["--no-such-option"] : args;
    vi.doMock("node:child_process", () => ({
      ...actual,
      spawn: (command: string, args?: string[], opts?: unknown) =>
        cli.spawn(gateCannotStart && args?.some((arg) => arg.includes("gate.js")) ? "no-such-shell" : command, fate(command, args), opts),
      execFile: (command: string, args: string[], ...rest: unknown[]) =>
        (actual.execFile as (...all: unknown[]) => unknown)(command, fate(command, args), ...rest),
    }));
  });

  afterEach(async () => {
    vi.doUnmock("node:child_process");
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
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
  const checkPasses = reviewerSays('{"findings":[],"summary":"checked"}');

  /** The prompt cache settings each call was given. */
  const cacheSettings = (calls: CliInvocation[]) => calls.map(({ env }) => ({
    ...(env.DISABLE_PROMPT_CACHING ? { off: env.DISABLE_PROMPT_CACHING } : {}),
    ...(env.FORCE_PROMPT_CACHING_5M ? { fiveMinutes: env.FORCE_PROMPT_CACHING_5M } : {}),
  }));
  const CACHE_OFF = { off: "1" };
  const CACHE_5M = { fiveMinutes: "1" };

  const FIX_SESSION = "sess-quick-fix";
  /** A fix session that edits `edits` and answers `results` as its last message. */
  const fixSession = (results: object[], edits: Record<string, string> = {}): ScriptedTurn => () => {
    for (const [path, content] of Object.entries(edits)) writeFileSync(join(projectDir, path), content, "utf-8");
    const answer = JSON.stringify({ results });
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
    // The operator's own Claude settings already allow staging and committing.
    mkdirSync(join(projectDir, ".claude"), { recursive: true });
    writeFileSync(
      join(projectDir, ".claude", "settings.local.json"),
      JSON.stringify({ permissions: { allow: ["Bash(git add:*)", "Bash(git commit:*)"] } }),
      "utf-8",
    );
    execFileSync("git", ["add", "-f", ".claude/settings.local.json"], { cwd: projectDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-qm", "test: operator permissions"], { cwd: projectDir, stdio: "ignore" });
    // Reasons long enough that the answer runs past the 500-character summary.
    const longReason = "feature is now a number, so count(feature) returns the count it was asked for ".repeat(4).trim();
    cli.script(
      workWritesNewFile, reviewerSays(FINDINGS), reviewerSays(FINDINGS),
      fixSession(
        [{ n: 1, action: "fixed", reason: longReason }, { n: 2, action: "fixed", reason: "same problem" }],
        { "feature.ts": "export const feature = 1;\n" },
      ),
    );

    const { run } = await runLoop({ quickReview: { reviews: 2 } });
    const quick = run.quickReview!;

    // A fresh session (no resume), given only the numbered findings.
    const fixCall = cli.invocations[3]!;
    expect(fixCall.args).not.toContain("--resume");
    // As in the trials: only these tools exist, so no shell, whatever the
    // operator's settings allow, and no MCP server.
    expect(fixCall.args[fixCall.args.indexOf("--tools") + 1]).toBe("Read,Edit,Grep,Glob");
    expect(fixCall.args).toContain("--strict-mcp-config");
    expect(fixCall.args).not.toContain("--mcp-config");
    // No settings load, so no hook of the operator's runs a command after an edit.
    expect(fixCall.args[fixCall.args.indexOf("--setting-sources") + 1]).toBe("");
    // The executor keeps its own tools.
    expect(cli.invocations[0]!.args).not.toContain("--tools");
    expect([...fixCall.args, fixCall.stdin].join("\n")).toContain("You are the engineer who wrote this change.");
    expect(fixCall.stdin).toContain("1. [medium/should-fix] feature is a string");
    expect(fixCall.stdin).toContain("2. [medium/should-fix] feature is a string");
    expect(fixCall.stdin).not.toContain("## Task:");

    expect(run.status).toBe("completed");
    expect(quick.findings.map((f) => [f.outcome, f.reason])).toEqual([
      ["fixed", longReason],
      ["fixed", "same problem"],
    ]);
    expect(quick.fix).toMatchObject({ vendor: "claude", changedFiles: ["feature.ts"], findings: ["q1", "q2"] });

    // Committed on its own, with the run's trailers, and nothing left behind.
    expect(quick.fix!.commit).toMatch(/^[0-9a-f]{40}$/);
    const message = execFileSync("git", ["log", "-1", "--format=%B", quick.fix!.commit!], { cwd: projectDir, encoding: "utf-8" });
    expect(message).toContain(`fix(review): apply quick review fixes (run ${run.id})`);
    expect(message).toContain("N-DX: quick review fix (task task-1)");
    expect(message).toContain("N-DX-Item: task-1");
    const committed = execFileSync("git", ["show", "--name-only", "--format=", quick.fix!.commit!], { cwd: projectDir, encoding: "utf-8" });
    // The completion's PRD write is folded into the fix's commit, and the
    // record follows the amended commit, as `run.review.repairCommit` does.
    expect(committed.trim().split("\n").filter((path) => !path.startsWith(".rex/"))).toEqual(["feature.ts"]);
    expect(quick.fix!.commit).toBe(execFileSync("git", ["rev-parse", "HEAD"], { cwd: projectDir, encoding: "utf-8" }).trim());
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


  describe("validating and checking the fix", () => {
    const WORK = "export const feature = 'quick';\n";
    /** The task's validation (rex `test`): fails while feature.ts says BROKEN. */
    beforeEach(async () => {
      writeFileSync(
        join(projectDir, "validate.js"),
        'const fs = require("node:fs");\n' +
          'if (fs.readFileSync("feature.ts", "utf-8").includes("BROKEN")) { console.error("feature.ts is BROKEN"); process.exit(1); }\n',
        "utf-8",
      );
      writeFileSync(join(projectDir, "old.ts"), "old\n", "utf-8");
      const rexConfigPath = join(rexDir, "config.json");
      const rexConfig = JSON.parse(readFileSync(rexConfigPath, "utf-8")) as Record<string, unknown>;
      writeFileSync(rexConfigPath, JSON.stringify({ ...rexConfig, test: "node validate.js" }), "utf-8");
      const config = await loadConfig(henchDir);
      await saveConfig(henchDir, { ...config, autoCommit: false });
      execFileSync("git", ["add", "-A"], { cwd: projectDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-qm", "test: validation"], { cwd: projectDir, stdio: "ignore" });
    });

    const workLeavesItUncommitted: ScriptedTurn = () => {
      writeFileSync(join(projectDir, "feature.ts"), WORK, "utf-8");
      writeFileSync(join(projectDir, ".hench-commit-msg.txt"), "feat: the feature\n", "utf-8");
      return { lines: [initLine(WORK_SESSION), resultLine(WORK_SESSION, "Done.")] };
    };
    const breaks = fixSession([{ n: 1, action: "fixed", reason: "r" }], { "feature.ts": "BROKEN\n", "extra.ts": "new\n" });
    const removesOld: ScriptedTurn = () => {
      rmSync(join(projectDir, "old.ts"));
      return breaks();
    };

    const setAutoCommit = async (): Promise<void> => {
      await saveConfig(henchDir, { ...(await loadConfig(henchDir)), autoCommit: true });
      execFileSync("git", ["commit", "-qam", "test: autoCommit"], { cwd: projectDir, stdio: "ignore" });
    };
    const workCommitsIt: ScriptedTurn = () => {
      writeFileSync(join(projectDir, "feature.ts"), WORK, "utf-8");
      execFileSync("git", ["add", "feature.ts"], { cwd: projectDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-qm", "feat: the feature"], { cwd: projectDir, stdio: "ignore" });
      return { lines: [initLine(WORK_SESSION), resultLine(WORK_SESSION, "Committed.")] };
    };
    /** The fix also leaves a repository of its own, which no restore can put back, on any platform and as root. */
    const withNestedRepo = (turn: ScriptedTurn): ScriptedTurn => (call) => {
      execFileSync("git", ["init", "-q", join(projectDir, "nested")], { stdio: "ignore" });
      writeFileSync(join(projectDir, "nested", "a.txt"), "a\n", "utf-8");
      return turn(call);
    };
    /** The run failed over a fix still in the tree, where feature.ts is `fixed`, and nothing of it is staged or committed. */
    const expectHeld = async (
      run: Awaited<ReturnType<typeof runLoop>>["run"], fixed: string, reason: RegExp,
    ): Promise<void> => {
      const fix = run.quickReview!.fix!;
      expect(fix.undone).toBeUndefined();
      expect([...fix.held!.files].sort()).toEqual(["feature.ts", "nested/"]);
      expect(run.status).toBe("failed");
      expect(run.error).toMatch(/^The quick review fix could not be undone \(nested\/ is a repository of its own/);
      expect(run.error).toMatch(reason);
      for (const named of [...fix.held!.files, fix.undonePatch!, "run the task again"]) expect(run.error).toContain(named);
      expect(run.diagnosis?.summary).toMatch(/^The run stopped before it completed the task, and its quick review fix was not undone: /);
      expect(readFileSync(fix.undonePatch!, "utf-8")).toContain(`+${fixed}`);

      const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
      expect(readFileSync(join(projectDir, "feature.ts"), "utf-8")).toBe(fixed);
      expect(git("diff", "--cached", "--name-only")).toBe("");
      expect(git("log", "--format=", "-p", `${run.startHead}..HEAD`)).not.toContain(fixed.trim());
      expect(fix.commit).toBeUndefined();

      const { createStore } = await import("@n-dx/rex/dist/store/index.js");
      expect((await createStore("file", rexDir).getItem("task-1"))!.status).toBe("pending");
    };

    it.each([true, false])("ends failed, with no review pass and no test gate, when the undo fails (autoCommit %s)", async (autoCommit) => {
      writeFileSync(join(projectDir, "gate.js"), 'require("node:fs").appendFileSync(".git/gate-runs", "x");\n', "utf-8");
      await saveConfig(henchDir, { ...(await loadConfig(henchDir)), fullTestCommand: "node gate.js" });
      execFileSync("git", ["add", "-A"], { cwd: projectDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-qm", "test: a gate"], { cwd: projectDir, stdio: "ignore" });
      if (autoCommit) await setAutoCommit();
      const mustFix = reviewerSays(JSON.stringify({ findings: [{ title: "feature lost its export", location: "feature.ts",
        severity: "high", verdict: "must-fix", scenario: "import { feature } -> undefined" }], summary: "s" }));
      const fixes = (n: number) =>
        fixSession([{ n: 1, action: "fixed", reason: "r" }], { "feature.ts": `const feature = ${n};\n` });
      cli.script(
        autoCommit ? workCommitsIt : workLeavesItUncommitted, reviewerSays(FINDINGS),
        withNestedRepo(fixes(1)), mustFix, fixes(2), mustFix,
      );

      const { run } = await runLoop({ quickReview: { reviews: 1 }, reviewPass: true });

      expect(cli.invocations).toHaveLength(6);
      expect(run.review).toBeUndefined();
      expect(run.testGate).toBeUndefined();
      expect(readdirSync(join(projectDir, ".git"))).not.toContain("gate-runs");
      await expectHeld(run, "const feature = 2;\n", /the check of the fix and its repair found 1 must-fix/);
    });

    it("resumes the fix session once with the failing output, then puts back every file the fix touched", async () => {
      cli.script(workLeavesItUncommitted, reviewerSays(FINDINGS), removesOld, fixSession([{ n: 1, action: "fixed", reason: "again" }]));

      const { run } = await runLoop({ quickReview: { reviews: 1 } });

      expect(cli.invocations).toHaveLength(4);
      const repair = cli.invocations[3]!;
      expect(repair.args).toEqual(expect.arrayContaining(["--resume", FIX_SESSION]));
      expect(repair.args[repair.args.indexOf("--tools") + 1]).toBe("Read,Edit,Grep,Glob");
      expect(repair.stdin).toContain("feature.ts is BROKEN");
      expect(repair.stdin).not.toContain("feature is a string");

      expect([run.status, run.error]).toEqual(["completed", undefined]);
      const fix = run.quickReview!.fix!;
      expect(fix.undone).toMatch(/^validation failed after the fix and its repair: Tests failed: feature\.ts is BROKEN/);
      expect(fix.repair).toEqual({ after: "validation", changedFiles: [] });
      expect(run.quickReview!.findings[0]).toMatchObject({ outcome: "deferred" });
      expect(run.quickReview!.findings[0]!.reason).toMatch(/^the fix was undone: /);

      // The task's work is what was committed; the fix left nothing behind.
      const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
      expect(git("show", "HEAD:feature.ts")).toBe(WORK);
      expect(git("show", "HEAD:old.ts")).toBe("old\n");
      expect(readFileSync(join(projectDir, "old.ts"), "utf-8")).toBe("old\n");
      expect(git("status", "--porcelain", "--", "feature.ts", "old.ts", "extra.ts")).toBe("");

      // What it took out is kept, and the summary names the file.
      expect(fix.undoneValidation).toBeUndefined();
      expect(fix.undonePatch).toBe(join(henchDir, "reviews", `${run.id}-quick-undone.patch`));
      expect(readFileSync(fix.undonePatch!, "utf-8")).toContain("+BROKEN");
      const { formatRunQuickReviewStatus } = await import("../../src/agent/analysis/quick-review.js");
      expect(formatRunQuickReviewStatus(run.quickReview, run.id).join("\n")).toContain(fix.undonePatch!);
    });

    describe("telling the fix's files from everything else", () => {
      const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
      const read = (path: string) => readFileSync(join(projectDir, path), "utf-8");
      const GOOD = "export const feature = 1;\n";
      const fixed = [{ n: 1, action: "fixed", reason: "r" }];
      const checked = reviewerSays('{"findings":[],"summary":"checked"}');
      /** A branch beside the current one, holding theirs.ts and its own extra.ts. */
      const otherBranch = (): { home: string; heads: () => string[]; before: string[] } => {
        const home = git("branch", "--show-current").trim();
        git("checkout", "-qb", "other");
        writeFileSync(join(projectDir, "theirs.ts"), "theirs\n", "utf-8");
        writeFileSync(join(projectDir, "extra.ts"), "their extra\n", "utf-8");
        git("add", "theirs.ts", "extra.ts");
        git("commit", "-qm", "chore: theirs");
        git("checkout", "-q", home);
        const heads = () => [git("rev-parse", home), git("rev-parse", "other")];
        return { home, heads, before: heads() };
      };

      describe("when the fix takes an ignore rule out", () => {
        let rules: string;
        beforeEach(() => {
          let present = "";
          try { present = read(".gitignore"); } catch { /* the fixture has none */ }
          rules = `${present}*.log\nkept/\n.run-logs/\n`;
          writeFileSync(join(projectDir, ".gitignore"), rules, "utf-8");
          git("add", ".gitignore");
          git("commit", "-qm", "test: ignore rules");
          for (const folder of ["kept", "logs"]) mkdirSync(join(projectDir, folder));
          for (const path of ["local.log", "logs/old.log", "kept/data.txt"]) writeFileSync(join(projectDir, path), "mine\n", "utf-8");
        });
        const fixUnignores: ScriptedTurn = (call) => {
          writeFileSync(join(projectDir, "logs", "new.ts"), "new\n", "utf-8");
          return fixSession(fixed, { "feature.ts": GOOD, ".gitignore": "# nothing\n" })(call);
        };
        const expectNotCommitted = (): void => {
          for (const path of ["local.log", "logs/old.log", "kept/data.txt"]) {
            expect(read(path)).toBe("mine\n");
            expect(git("log", "--all", "--format=%H", "--", path)).toBe("");
          }
          expect(git("ls-tree", "-r", "--name-only", "HEAD")).not.toContain("local.log");
        };
        const expectUntouched = (): void => {
          expectNotCommitted();
          expect(read(".gitignore")).toBe(rules);
        };
        /** Validation runs `first`, then writes .gitignore without its rules while `when` holds. */
        const validationUnignores = (when: string, first = ""): void => {
          writeFileSync(join(projectDir, "validate.js"),
            'const fs = require("node:fs");\n' +
              'const source = fs.readFileSync("feature.ts", "utf-8");\n' +
              `${first}\nif (${when}) fs.writeFileSync(".gitignore", "# nothing\\n");\n`, "utf-8");
          git("commit", "-qam", "test: validation writes .gitignore");
        };

        describe.each([true, false])("and it is validation that does, after the fix (autoCommit %s)", (autoCommit) => {
          beforeEach(async () => {
            if (autoCommit) await setAutoCommit();
          });
          const work: ScriptedTurn = (call) => (autoCommit ? workCommitsIt : workLeavesItUncommitted)(call);

          it("keeps a fix whose repair puts the rule back", async () => {
            validationUnignores('source.includes("= 1;")');
            const repaired = "export const feature = 2;\n";
            cli.script(work, reviewerSays(FINDINGS), fixSession(fixed, { "feature.ts": GOOD }),
              (call) => fixSession(fixed, { "feature.ts": repaired, ".gitignore": rules })(call), checked);

            const { run } = await runLoop({ quickReview: { reviews: 1 } });

            expect(cli.invocations[3]!.stdin).toContain("3 file(s): kept/data.txt, local.log, logs/old.log");
            expect([run.status, run.error]).toEqual(["completed", undefined]);
            expect(run.quickReview!.fix!.undone).toBeUndefined();
            expect(git("show", "HEAD:feature.ts")).toBe(repaired);
            expectUntouched();
          });

          it("undoes a fix whose repair does not", async () => {
            validationUnignores('source.includes("= 1;")');
            cli.script(work, reviewerSays(FINDINGS), fixSession(fixed, { "feature.ts": GOOD }), fixSession(fixed));

            const { run } = await runLoop({ quickReview: { reviews: 1 } });

            expect([run.status, run.error]).toEqual(["completed", undefined]);
            expect(run.quickReview!.fix!.undone).toMatch(/git ignored these files before the fix/);
            expect(run.quickReview!.fix!.held).toBeUndefined();
            expect(git("show", "HEAD:feature.ts")).toBe(WORK);
            expectUntouched();
          });

          it.each(["validation", "the full test gate"])("fails the run when it does so again after an undo for %s", async (by) => {
            const drop = 'fs.writeFileSync(".git/drop", "");';
            validationUnignores('fs.existsSync(".git/drop")', by === "validation" ? `if (source.includes("= 1;")) ${drop}` : "");
            if (by !== "validation") {
              writeFileSync(join(projectDir, ".git", "gate.cjs"), `const fs = require("node:fs");\n${drop}\nprocess.exit(1);\n`, "utf-8");
              await saveConfig(henchDir, { ...(await loadConfig(henchDir)), fullTestCommand: "node .git/gate.cjs" });
              git("update-index", "--assume-unchanged", ".hench/config.json");
            }
            cli.script(work, reviewerSays(FINDINGS), fixSession(fixed, { "feature.ts": GOOD }),
              by === "validation" ? fixSession(fixed) : checked);

            const { run } = await runLoop({ quickReview: { reviews: 1 } });

            expect(run.status).toBe("failed");
            expect(run.error).toMatch(/^The quick review fix was undone, but .*git ignored these files before the fix/);
            expect(run.error).toContain("local.log");
            expect(run.error).toContain("run the task again");
            expect(run.diagnosis?.summary).toMatch(/was undone, but git still shows files it ignored before the fix/);
            expect(run.quickReview!.fix!.undone).toBeDefined();
            expect(run.quickReview!.findings[0]).toMatchObject({ outcome: "deferred" });
            expect(read("feature.ts")).toBe(WORK);
            expect(git("log", "-1", "--format=%s")).toBe(autoCommit ? "feat: the feature\n" : "test: validation writes .gitignore\n");
            expectNotCommitted();
          });
        });

        it.each([true, false])("keeps a fix whose repair puts it back, without the files it had shown (autoCommit %s)", async (autoCommit) => {
          if (autoCommit) await setAutoCommit();
          const putsBack: ScriptedTurn = (call) => fixSession(fixed, { ".gitignore": rules })(call);
          cli.script(autoCommit ? workCommitsIt : workLeavesItUncommitted, reviewerSays(FINDINGS), fixUnignores, putsBack, checked);

          const { run } = await runLoop({ quickReview: { reviews: 1 } });

          expect(cli.invocations[3]!.stdin).toContain("3 file(s): kept/data.txt, local.log, logs/old.log");
          expect(cli.invocations[4]!.stdin).not.toContain("local.log");
          expect([run.status, run.error]).toEqual(["completed", undefined]);
          expect([...run.quickReview!.fix!.changedFiles].sort()).toEqual([".gitignore", "feature.ts", "logs/new.ts"]);
          expect(git("show", "HEAD:feature.ts")).toBe(GOOD);
          // New in a folder that held only ignored files: the fix's own.
          expect(git("show", "HEAD:logs/new.ts")).toBe("new\n");
          expectUntouched();
        });

        it("undoes a fix whose repair leaves it out, and keeps the files", async () => {
          cli.script(workLeavesItUncommitted, reviewerSays(FINDINGS), fixUnignores, fixSession(fixed));

          const { run } = await runLoop({ quickReview: { reviews: 1 } });

          expect([run.status, run.error]).toEqual(["completed", undefined]);
          expect(run.quickReview!.fix!.undone).toMatch(/git ignored these files before the fix/);
          expect(readFileSync(run.quickReview!.fix!.undonePatch!, "utf-8")).not.toContain("local.log");
          expect(git("show", "HEAD:feature.ts")).toBe(WORK);
          expect(readdirSync(join(projectDir, "logs"))).toEqual(["old.log"]);
          expectUntouched();
        });
      });

      it("starts no fix session when the first snapshot fails, even if the next would work", async () => {
        cli.script(workLeavesItUncommitted, (call) => {
          failSnapshots = 1;
          return reviewerSays(FINDINGS)(call);
        });

        const { run } = await runLoop({ quickReview: { reviews: 1 } });

        expect(cli.invocations).toHaveLength(2);
        expect(run.quickReview!.fix!.notStarted).toMatch(/^could not copy the working tree before the fix: git status /);
        expect([run.status, run.error]).toEqual(["completed", undefined]);
        expect(git("show", "HEAD:feature.ts")).toBe(WORK);
      });

      it.each([1, 2])("reads the tree again after the session, and holds the fix when that fails too (%i failed)", async (failed) => {
        cli.script(workLeavesItUncommitted, reviewerSays(FINDINGS), (call) => {
          failSnapshots = failed;
          return fixSession(fixed, { "feature.ts": GOOD })(call);
        }, checked);

        const { run } = await runLoop({ quickReview: { reviews: 1 } });

        const fix = run.quickReview!.fix!;
        if (failed === 1) {
          expect(run.status).toBe("completed");
          expect(fix.changedFiles).toEqual(["feature.ts"]);
          return;
        }
        expect(run.status).toBe("failed");
        expect(run.error).toContain("Files: not known");
        expect(fix.held!.reason).toMatch(/cannot be told \(git status /);
        expect(run.quickReview!.findings[0]).toMatchObject({ outcome: "deferred" });
        expect(read("feature.ts")).toBe(GOOD);
        expect(git("log", "--all", "--format=%H", "--", "feature.ts")).toBe("");
      });

      it("starts no fix session when the checkout moves to another branch while the reviewer works", async () => {
        await setAutoCommit();
        const { heads } = otherBranch();
        let before: string[] = [];
        cli.script(workCommitsIt, (call) => {
          git("checkout", "-q", "other");
          before = heads();
          return reviewerSays(FINDINGS)(call);
        }, fixSession(fixed, { "theirs.ts": "overwritten\n" }), checked);

        const { run } = await runLoop({ quickReview: { reviews: 1 } });

        expect(cli.invocations).toHaveLength(2);
        expect(run.quickReview!.fix!.notStarted).toMatch(/but HEAD is now on "other"/);
        expect(run.quickReview!.findings[0]).toMatchObject({ outcome: "deferred" });
        expect([read("theirs.ts"), read("extra.ts")]).toEqual(["theirs\n", "their extra\n"]);
        expect(git("status", "--porcelain", "--untracked-files=no", "--", ".", ":!.rex", ":!.hench")).toBe("");
        expect(heads()).toEqual(before);
      });

      it("holds the fix and restores nothing when the checkout moves to another branch while it runs", async () => {
        const { heads, before } = otherBranch();
        cli.script(workLeavesItUncommitted, reviewerSays(FINDINGS), (call) => {
          git("checkout", "-q", "other");
          return fixSession(fixed, { "feature.ts": "BROKEN\n" })(call);
        }, fixSession(fixed));

        const { run } = await runLoop({ quickReview: { reviews: 1 } });

        expect(cli.invocations).toHaveLength(3);
        expect(run.status).toBe("failed");
        const fix = run.quickReview!.fix!;
        expect(fix.held!.reason).toMatch(/but HEAD is now on "other"/);
        expect([fix.changedFiles, fix.held!.files]).toEqual([[], []]);
        expect([read("theirs.ts"), read("extra.ts"), read("feature.ts")]).toEqual(["theirs\n", "their extra\n", "BROKEN\n"]);
        expect(heads()).toEqual(before);
      });

      it("restores nothing when the checkout moved between the fix and the undo", async () => {
        const { heads, before } = otherBranch();
        // The wider gate moves the checkout and then rejects the fix.
        writeFileSync(join(projectDir, ".git", "gate.cjs"),
          'require("node:fs").rmSync("extra.ts");\n' +
          'require("node:child_process").execFileSync("git", ["checkout", "-q", "other"]);\nprocess.exit(1);\n', "utf-8");
        await saveConfig(henchDir, { ...(await loadConfig(henchDir)), fullTestCommand: "node .git/gate.cjs" });
        git("update-index", "--assume-unchanged", ".hench/config.json");
        cli.script(workLeavesItUncommitted, reviewerSays(FINDINGS), fixSession(fixed, { "feature.ts": GOOD, "extra.ts": "new\n" }), checked);

        const { run } = await runLoop({ quickReview: { reviews: 1 } });

        expect(run.status).toBe("failed");
        expect(run.quickReview!.fix!.held!.reason).toMatch(/but HEAD is now on "other"/);
        expect(run.quickReview!.fix!.undonePatch).toBeUndefined();
        expect([read("theirs.ts"), read("extra.ts"), read("feature.ts")]).toEqual(["theirs\n", "their extra\n", GOOD]);
        expect(heads()).toEqual(before);
      });

      it("holds a Claude fix when somebody else commits while it runs", async () => {
        cli.script(workLeavesItUncommitted, reviewerSays(FINDINGS), (call) => {
          writeFileSync(join(projectDir, "theirs.ts"), "theirs\n", "utf-8");
          git("add", "theirs.ts");
          git("commit", "-qm", "chore: theirs");
          return fixSession(fixed, { "feature.ts": "BROKEN\n" })(call);
        }, fixSession(fixed));

        const { run } = await runLoop({ quickReview: { reviews: 1 } });

        expect(run.status).toBe("failed");
        expect(run.quickReview!.fix!.held!.reason).toMatch(/HEAD moved from .* and the fix session cannot commit/);
        expect(read("theirs.ts")).toBe("theirs\n");
        expect(git("log", "-1", "--format=%s")).toBe("chore: theirs\n");
      });

      it("leaves a review's repairs unknown, and the review usable, when its snapshot fails", async () => {
        const reviews: ScriptedTurn = (call) => {
          const path = /(\S+[\\/]\.hench[\\/]reviews[\\/][\w-]+\.json)/.exec(call.stdin)![1]!;
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, JSON.stringify({ taskId: "task-1", fixesApplied: false, summary: "s", findings: [] }), "utf-8");
          failSnapshots = 1;
          return { lines: [initLine(WORK_SESSION), resultLine(WORK_SESSION, "Report written.")] };
        };
        cli.script(workLeavesItUncommitted, reviews);

        const { run } = await runLoop({ reviewPass: true });

        expect(failSnapshots).toBeLessThan(1);
        expect([run.status, run.error]).toEqual(["completed", undefined]);
        expect(run.review).toMatchObject({ findingCount: 0 });
        expect(run.review!.failed).toBeUndefined();
        expect(run.review!.repairedFiles).toBeUndefined();
      });
    });

    it("charges the step and the run once for a check that times out after reporting usage", async () => {
      const call = "../../src/agent/lifecycle/quick-reviewer-call.js";
      const timedOut = Object.assign(new Error("codex exec timed out after 5ms"), { tokenUsage: { input: 7, output: 4 } });
      vi.doMock(call, async (importOriginal) => ({
        ...(await importOriginal<typeof import("../../src/agent/lifecycle/quick-reviewer-call.js")>()),
        // Only the check has instructions of its own.
        createQuickReviewer: (opts: { systemPrompt?: string }) => async () => {
          if (opts.systemPrompt) throw timedOut;
          return { text: FINDINGS };
        },
      }));
      try {
        cli.script(workLeavesItUncommitted, fixSession([{ n: 1, action: "fixed", reason: "r" }], { "feature.ts": "export const feature = 1;\n" }));

        const { run } = await runLoop({ quickReview: { reviews: 1 } });

        expect([run.status, run.error]).toEqual(["completed", undefined]);
        expect(run.quickReview!.fix!.checks).toEqual([{ findings: [], notRun: timedOut.message }]);
        expect(run.quickReview!.spend).toMatchObject({ turns: 1, input: 7, output: 4 });
        expect(run.turnTokenUsage!.filter((t) => t.input === 7 && t.output === 4)).toHaveLength(1);
      } finally {
        vi.doUnmock(call);
      }
    });

    it("builds a tracked file again from the restored source after an undo", async () => {
      writeFileSync(join(projectDir, "built.js"), "built from nothing\n", "utf-8");
      writeFileSync(
        join(projectDir, "validate.js"),
        'const fs = require("node:fs");\n' +
          'const source = fs.readFileSync("feature.ts", "utf-8");\n' +
          'fs.writeFileSync("built.js", "// built\\n" + source);\n' +
          'if (source.includes("BROKEN")) process.exit(1);\n',
        "utf-8",
      );
      execFileSync("git", ["add", "-A"], { cwd: projectDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-qm", "test: a build"], { cwd: projectDir, stdio: "ignore" });
      cli.script(workLeavesItUncommitted, reviewerSays(FINDINGS), breaks);

      const { run } = await runLoop({ quickReview: { reviews: 1 } });

      expect([run.status, run.error]).toEqual(["completed", undefined]);
      expect(run.quickReview!.fix!.undone).toBeDefined();
      expect(readFileSync(join(projectDir, "built.js"), "utf-8")).toBe(`// built\n${WORK}`);
      expect(execFileSync("git", ["show", "HEAD:built.js"], { cwd: projectDir, encoding: "utf-8" })).toBe(`// built\n${WORK}`);
    });

    describe("when validation builds a file from the fix", () => {
      const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
      const read = (path: string) => readFileSync(join(projectDir, path), "utf-8");
      const GOOD = "export const feature = 1;\n";
      const checked = reviewerSays('{"findings":[],"summary":"checked"}');
      /** Validation builds `path` from feature.ts while `when` holds, and fails on BROKEN. The run commits its work. */
      const buildsInto = async (path: string, when = "true"): Promise<void> => {
        mkdirSync(dirname(join(projectDir, path)), { recursive: true });
        writeFileSync(join(projectDir, "validate.js"),
          'const fs = require("node:fs");\n' +
            'const source = fs.readFileSync("feature.ts", "utf-8");\n' +
            `if (${when}) fs.writeFileSync(${JSON.stringify(path)}, "// built\\n" + source);\n` +
            'if (source.includes("BROKEN")) process.exit(1);\n', "utf-8");
        git("add", "validate.js");
        await setAutoCommit();
      };
      /** The work session commits feature.ts and what is built from it. */
      const workCommitsBuild = (path: string): ScriptedTurn => (call) => {
        writeFileSync(join(projectDir, path), `// built\n${WORK}`, "utf-8");
        git("add", "-f", path);
        return workCommitsIt(call);
      };

      it.each(["built.js", "dist/built.js"])("gives the fix a tracked file: checked, committed and complete (%s)", async (path) => {
        // A tracked file counts even in a folder git ignores.
        writeFileSync(join(projectDir, ".git", "info", "exclude"), "dist/\n", "utf-8");
        await buildsInto(path);
        cli.script(workCommitsBuild(path), reviewerSays(FINDINGS), fixSession([{ n: 1, action: "fixed", reason: "r" }], { "feature.ts": GOOD }), checked);

        const { run } = await runLoop({ quickReview: { reviews: 1 } });

        expect([run.status, run.error]).toEqual(["completed", undefined]);
        expect(cli.invocations[3]!.stdin).toContain(`+++ b/${path}`);
        const fix = run.quickReview!.fix!;
        expect(fix.changedFiles).toEqual(["feature.ts", path]);
        const committed = git("show", "--name-only", "--format=", fix.commit!).trim().split("\n");
        expect(committed.filter((name) => !name.startsWith(".rex/")).sort()).toEqual(["feature.ts", path].sort());
        expect(git("show", `HEAD:${path}`)).toBe(`// built\n${GOOD}`);
        expect(git("status", "--porcelain", "--", "feature.ts", path)).toBe("");
      });

      it("leaves an untracked build output out of the check and the commit", async () => {
        await buildsInto("built.js");
        cli.script(workCommitsIt, reviewerSays(FINDINGS), fixSession([{ n: 1, action: "fixed", reason: "r" }], { "feature.ts": GOOD }), checked);

        const { run } = await runLoop({ quickReview: { reviews: 1 } });

        // Nobody's file: the uncommitted-work gate names it, as it does without a fix.
        expect(run.status).toBe("failed");
        expect(run.error).toMatch(/1 path\(s\) of its work are still uncommitted\.\n\s*built\.js/);
        expect(cli.invocations[3]!.stdin).toContain("+++ b/feature.ts");
        expect(cli.invocations[3]!.stdin).not.toContain("built.js");
        expect(run.quickReview!.fix!.changedFiles).toEqual(["feature.ts"]);
        expect(git("log", "--all", "--format=%H", "--", "built.js")).toBe("");
        expect(read("built.js")).toBe(`// built\n${GOOD}`);
      });

      it("puts a tracked file back with the undo, which validation does not build again", async () => {
        await buildsInto("built.js", 'source.includes("BROKEN")');
        cli.script(workCommitsBuild("built.js"), reviewerSays(FINDINGS), breaks, fixSession([]));

        const { run } = await runLoop({ quickReview: { reviews: 1 } });

        expect([run.status, run.error]).toEqual(["completed", undefined]);
        const fix = run.quickReview!.fix!;
        expect(fix.undone).toBeDefined();
        expect(readFileSync(fix.undonePatch!, "utf-8")).toContain("+++ b/built.js");
        expect(read("built.js")).toBe(`// built\n${WORK}`);
        expect(git("status", "--porcelain", "--", "feature.ts", "extra.ts", "built.js")).toBe("");
      });
    });

    describe("with the commit timer on (hench.commitMsgTimeoutMs)", () => {
      const MESSAGE = ".hench-commit-msg.txt";
      const FIXED = "export const feature = 1;\n";
      /** Longer than the timer needs: its 1 s poll for the message file, the timeout and the commit. */
      const PAST_TIMER_MS = 2_500;
      const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
      const gitOut = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
      const subjects = () => gitOut("log", "--format=%s", "-3").trim().split("\n");

      beforeEach(async () => {
        await saveConfig(henchDir, { ...(await loadConfig(henchDir)), commitMsgTimeoutMs: 500 });
        git("commit", "-qam", "test: commit timer");
      });

      const workStagesIt: ScriptedTurn = (call) => {
        const turn = workLeavesItUncommitted(call);
        git("add", "feature.ts");
        return turn;
      };
      /** No message yet, so the timer cannot run out before the quick review starts. */
      const workWithoutMessage: ScriptedTurn = (call) => {
        const turn = workStagesIt(call);
        rmSync(join(projectDir, MESSAGE));
        return turn;
      };
      /** The message appears while the reviewer works. */
      const reviewerAndMessage: ScriptedTurn = (call) => {
        writeFileSync(join(projectDir, MESSAGE), "feat: the feature\n", "utf-8");
        return reviewerSays(FINDINGS)(call);
      };
      const fixOutlastsTimer: ScriptedTurn = (call) => ({
        ...fixSession([{ n: 1, action: "fixed", reason: "r" }], { "feature.ts": FIXED })(call),
        until: sleep(PAST_TIMER_MS),
      });
      /** A review pass that leaves the run waiting until the timer has committed. */
      const waitsForTimer: ScriptedTurn = (call) => {
        const path = /(\S+[\\/]\.hench[\\/]reviews[\\/][\w-]+\.json)/.exec(call.stdin)![1]!;
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, JSON.stringify({ taskId: "task-1", fixesApplied: false, summary: "s", findings: [] }), "utf-8");
        return {
          lines: [initLine(WORK_SESSION), resultLine(WORK_SESSION, "Report written.")],
          until: vi.waitFor(() => expect(subjects()).toContain("feat: the feature"), { timeout: 20_000, interval: 50 })
            .catch(() => {}), // the test's own assertions report it
        };
      };

      it("commits the task with its fix when the quick review outlasts the timer", async () => {
        cli.script(workWithoutMessage, reviewerAndMessage, fixOutlastsTimer, checkPasses);

        const { run } = await runLoop({ quickReview: { reviews: 1 } });

        expect([run.status, run.error]).toEqual(["completed", undefined]);
        expect(run.quickReview!.fix).toMatchObject({ changedFiles: ["feature.ts"], checks: [{ passed: true }] });
        expect(subjects().slice(0, 2)).toEqual(["feat: the feature", "test: commit timer"]);
        expect(gitOut("show", "HEAD:feature.ts")).toBe(FIXED);
      });

      it("lets the timer commit once a quick review that changed nothing is over", async () => {
        const findsNothing: ScriptedTurn = (call) => {
          reviewerAndMessage(call);
          return checkPasses(call);
        };
        cli.script(workWithoutMessage, findsNothing, waitsForTimer);

        const { run } = await runLoop({ quickReview: { reviews: 1 }, reviewPass: true });

        expect([run.status, run.error]).toEqual(["completed", undefined]);
        expect(subjects()).toContain("feat: the feature");
        expect(vi.mocked(console.log).mock.calls.flat().join("\n")).toContain("Auto-commit: committed staged changes");
      });

      it.each([true, false])("commits nothing while the fix waits for a gate that rejects it (review pass staged it: %s)", async (staged) => {
        writeFileSync(join(projectDir, ".git", "gate.cjs"),
          'const fs = require("node:fs");\nfs.appendFileSync(".git/gate-runs", "x");\n' +
          'if (fs.readFileSync("feature.ts", "utf-8").includes("= 1;")) process.exit(1);\n', "utf-8");
        await saveConfig(henchDir, { ...(await loadConfig(henchDir)), fullTestCommand: "node .git/gate.cjs" });
        git("commit", "-qam", "test: a gate");
        let afterReview: string[] = [];
        const outlastsTimer: ScriptedTurn = (call) => {
          const { lines } = waitsForTimer(call);
          if (staged) git("add", "feature.ts");
          return { lines, until: sleep(PAST_TIMER_MS).then(() => { afterReview = subjects(); }) };
        };
        cli.script(workWithoutMessage, reviewerAndMessage,
          fixSession([{ n: 1, action: "fixed", reason: "r" }], { "feature.ts": FIXED }), checkPasses, outlastsTimer);

        const { run } = await runLoop({ quickReview: { reviews: 1 }, reviewPass: true });

        expect(afterReview[0]).toBe("test: a gate");
        expect([run.status, run.error]).toEqual(["completed", undefined]);
        expect(readFileSync(join(projectDir, ".git", "gate-runs"), "utf-8")).toBe("xx");
        expect(run.quickReview!.fix!.undone).toMatch(/^the full test gate failed with the fix/);
        expect(gitOut("show", "HEAD:feature.ts")).toBe(WORK);
        expect(gitOut("log", "--format=", "-p", `${run.startHead}..HEAD`)).not.toContain(FIXED.trim());
      });

      it("lets the timer commit as before when quick review is off", async () => {
        cli.script(workStagesIt, waitsForTimer);

        const { run } = await runLoop({ reviewPass: true });

        expect([run.status, run.error, run.quickReview]).toEqual(["completed", undefined, undefined]);
        expect(subjects()).toContain("feat: the feature");
      });

      it("leaves no timer behind when the run is stopped in the quick review", async () => {
        const stop = new AbortController();
        const originalTTY = process.stdin.isTTY;
        Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
        // Somebody takes longer than the timer to answer the diff prompt that follows.
        const atPrompt: string[][] = [];
        vi.doMock("node:readline", () => ({
          createInterface: () => ({
            question: (_text: string, answer: (reply: string) => void) => {
              void sleep(PAST_TIMER_MS).then(() => { atPrompt.push(subjects()); answer("y"); });
            },
            close: () => {}, on: () => {}, removeListener: () => {},
          }),
        }));
        cli.script(workWithoutMessage, reviewerAndMessage, fixOutlastsTimer, (call) => {
          stop.abort(new Error("interrupted"));
          return checkPasses(call);
        });
        try {
          await runLoop({
            quickReview: { reviews: 1 }, abortSignal: stop.signal, approveDiff: true, autonomous: false, yes: false,
          });
        } finally {
          Object.defineProperty(process.stdin, "isTTY", { value: originalTTY, configurable: true });
          vi.doUnmock("node:readline");
        }
        expect(atPrompt[0]![0]).toBe("test: commit timer");
      });
    });

    describe("when the full test gate runs after it", () => {
      const goodFix = fixSession([{ n: 1, action: "fixed", reason: "a number now" }], { "feature.ts": "export const feature = 1;\n" });
      const checked = checkPasses;
      /** A gate that notes each run and fails while feature.ts matches `rejects`. */
      const gateRejects = async (rejects: string, waitMs = 0): Promise<void> => {
        writeFileSync(
          join(projectDir, "gate.js"),
          'const fs = require("node:fs");\n' +
            'fs.appendFileSync(".git/gate-runs", "x");\n' +
            `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${waitMs});\n` +
            `if (fs.readFileSync("feature.ts", "utf-8").includes(${JSON.stringify(rejects)})) { console.error("wider test failed"); process.exit(1); }\n`,
          "utf-8",
        );
        const config = await loadConfig(henchDir);
        await saveConfig(henchDir, { ...config, fullTestCommand: "node gate.js" });
        execFileSync("git", ["add", "-A"], { cwd: projectDir, stdio: "ignore" });
        execFileSync("git", ["commit", "-qm", "test: a gate"], { cwd: projectDir, stdio: "ignore" });
      };
      const gateRuns = () => readFileSync(join(projectDir, ".git", "gate-runs"), "utf-8").length;

      it("undoes a fix the gate rejects and completes on the task's own work", async () => {
        await gateRejects("= 1;");
        cli.script(workLeavesItUncommitted, reviewerSays(FINDINGS), goodFix, checked);

        const { run } = await runLoop({ quickReview: { reviews: 1 } });

        expect([run.status, run.error]).toEqual(["completed", undefined]);
        expect(gateRuns()).toBe(2);
        expect(run.testGate).toMatchObject({ ran: true, passed: true });
        expect(run.diagnostics?.testGateOutputTail).toBeUndefined();
        expect(run.quickReview!.fix!.undone).toMatch(/^the full test gate failed with the fix: /);
        expect(run.quickReview!.findings[0]).toMatchObject({ outcome: "deferred" });
        const report = JSON.parse(readFileSync(run.quickReview!.reportPath!, "utf-8"));
        expect(report.findings[0].outcome).toBe("deferred");
        expect(execFileSync("git", ["show", "HEAD:feature.ts"], { cwd: projectDir, encoding: "utf-8" })).toBe(WORK);
      });

      it.each([true, false])("commits nothing of a fix the gate rejects and the undo cannot take out (autoCommit %s)", async (autoCommit) => {
        await gateRejects("= 1;");
        if (autoCommit) await setAutoCommit();
        cli.script(autoCommit ? workCommitsIt : workLeavesItUncommitted, reviewerSays(FINDINGS), withNestedRepo(goodFix), checked);

        const { run } = await runLoop({ quickReview: { reviews: 1 } });

        expect(gateRuns()).toBe(1);
        expect(run.testGate).toMatchObject({ ran: true, passed: false });
        await expectHeld(run, "export const feature = 1;\n", /the full test gate failed with the fix/);
      });

      describe.each([true, false])("when the run is stopped (autoCommit %s)", (autoCommit) => {
        const FIXED = "export const feature = 1;\n";
        let stop: AbortController;
        beforeEach(() => { stop = new AbortController(); });

        const runStopped = async (
          check: ScriptedTurn = checked,
          { fix = goodFix, review, skipGate = false, work = autoCommit ? workCommitsIt : workLeavesItUncommitted, extra = {} }: {
            fix?: ScriptedTurn; review?: ScriptedTurn; skipGate?: boolean; work?: ScriptedTurn; extra?: Record<string, unknown>;
          } = {},
        ) => {
          if (autoCommit) await setAutoCommit();
          cli.script(work, reviewerSays(FINDINGS), fix, check, ...(review ? [review] : []));
          const config = { ...(await loadConfig(henchDir)), ...(skipGate ? { skipFullTestGate: true } : {}) };
          return (await runLoop({
            config, quickReview: { reviews: 1 }, abortSignal: stop.signal, ...(review ? { reviewPass: true } : {}), ...extra,
          })).run;
        };
        /** A session stopped while it works: what it wrote so far stays, and it gives no answer. */
        const stoppedSession = (session: string, edits: Record<string, string>): ScriptedTurn => () => {
          for (const [path, content] of Object.entries(edits)) writeFileSync(join(projectDir, path), content, "utf-8");
          setTimeout(() => stop.abort(new Error("interrupted")), 20);
          return { lines: [initLine(session)], hang: true };
        };
        const stopsInCheck: ScriptedTurn = (call) => {
          stop.abort(new Error("interrupted"));
          return checked(call);
        };
        /** How the full gate answers: skipped, passing, or with no suite to run. */
        const gateIs = async (gate: "skipped" | "passes" | "finds nothing"): Promise<{ skipGate: boolean }> => {
          await gateRejects("nothing in the file");
          if (gate === "finds nothing") {
            writeFileSync(join(projectDir, "gate.js"), 'console.log("test-gate: selected-suites=");\n', "utf-8");
            git("commit", "-qam", "test: a gate with nothing to test");
          }
          return { skipGate: gate === "skipped" };
        };
        /** Stop the run once it prints a matching line. */
        const stopAt = (line: RegExp): void => {
          vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
            if (line.test(args.join(" "))) stop.abort(new Error("interrupted"));
          });
        };
        const gitOut = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });

        const expectLeftInTree = async (
          run: Awaited<ReturnType<typeof runStopped>>, first: RegExp,
          { why = "the run was stopped before the full test gate passed with it", content = FIXED, isStopped = true } = {},
        ): Promise<void> => {
          expect(stop.signal.aborted).toBe(isStopped);
          const fix = run.quickReview!.fix!;
          expect(run.status).toBe("failed");
          expect(run.error).toMatch(first);
          expect(run.error).toContain(`The quick review fix was left as it is, because ${why}\nFiles: feature.ts\n`);
          expect(run.error).toContain(fix.undonePatch!);
          expect(readFileSync(fix.undonePatch!, "utf-8")).toContain(`+${content}`);
          expect(fix.held!.files).toEqual(["feature.ts"]);
          expect([fix.undone, fix.commit]).toEqual([undefined, undefined]);
          expect(run.quickReview!.findings[0]!.outcome).toBe("deferred");
          expect(JSON.parse(readFileSync(run.quickReview!.reportPath!, "utf-8")).findings[0].outcome).toBe("deferred");

          expect(readFileSync(join(projectDir, "feature.ts"), "utf-8")).toBe(content);
          for (const text of [FIXED.trim(), content.trim()]) {
            expect(gitOut("diff", "--cached")).not.toContain(text);
            expect(gitOut("log", "--format=", "-p", `${run.startHead}..HEAD`)).not.toContain(text);
          }
          const { createStore } = await import("@n-dx/rex/dist/store/index.js");
          expect((await createStore("file", rexDir).getItem("task-1"))!.status).toBe("pending");
        };

        it("holds a fix the gate rejects after a stop in the check", async () => {
          await gateRejects("= 1;");
          const run = await runStopped((call) => {
            stop.abort(new Error("interrupted"));
            return checked(call);
          });
          expect(gateRuns()).toBe(1);
          await expectLeftInTree(run, /^Test gate failed/);
        });

        it("holds a fix the gate rejects after a stop while it ran", async () => {
          await gateRejects("= 1;", 1_000);
          const poll = setInterval(() => {
            if (existsSync(join(projectDir, ".git", "gate-runs"))) stop.abort(new Error("interrupted"));
          }, 20);
          try {
            await expectLeftInTree(await runStopped(), /^Test gate failed/);
          } finally {
            clearInterval(poll);
          }
          expect(gateRuns()).toBe(1);
        });

        it("holds the fix when the gate was still waiting for the validation slot", async () => {
          // Without a task validation, only the gate asks for the slot.
          const rexConfigPath = join(rexDir, "config.json");
          const { test: _test, ...rexConfig } = JSON.parse(readFileSync(rexConfigPath, "utf-8")) as Record<string, unknown>;
          writeFileSync(rexConfigPath, JSON.stringify(rexConfig), "utf-8");
          const config = await loadConfig(henchDir);
          await saveConfig(henchDir, { ...config, testGate: { ...config.testGate, hostSlot: true } });
          await gateRejects("= 1;");
          const slotDir = join(projectDir, ".git", "validation-slot");
          vi.stubEnv("NDX_VALIDATION_SLOT_DIR", slotDir);
          const { acquireValidationSlot } = await import("../../src/process/validation-slot.js");
          const lease = await acquireValidationSlot({ slotDir, projectDir: "/elsewhere", env: {} });
          stopAt(/Waiting for the validation slot/);
          try {
            await expectLeftInTree(await runStopped(), /^Test gate did not run: /);
          } finally {
            await lease.release();
            vi.unstubAllEnvs();
          }
          expect(existsSync(join(projectDir, ".git", "gate-runs"))).toBe(false);
        });

        it("commits the fix when the stop comes after the gate passed", async () => {
          await gateRejects("nothing in the file");
          stopAt(/Test gate: passed/);
          const run = await runStopped();
          expect(stop.signal.aborted).toBe(true);
          expect([run.status, run.error]).toEqual(["completed", undefined]);
          expect(run.quickReview!.fix!.held).toBeUndefined();
          expect(gitOut("show", "HEAD:feature.ts")).toBe(FIXED);
        });

        it.each(["skipped", "passes", "finds nothing"] as const)("holds a fix the stop cut short (gate %s)", async (gate) => {
          const { skipGate } = await gateIs(gate);
          const run = await runStopped(checked, { fix: stoppedSession(FIX_SESSION, { "feature.ts": FIXED }), skipGate });
          // No check: the stopped session is the last call.
          expect(cli.invocations).toHaveLength(3);
          await expectLeftInTree(run, /^The quick review fix/, { why: "the run was stopped before its fix session finished" });
        });

        it.each(["skipped", "finds nothing"] as const)("holds a fix after a stop in its check (gate %s)", async (gate) => {
          const { skipGate } = await gateIs(gate);
          await expectLeftInTree(await runStopped(stopsInCheck, { skipGate }), /^The quick review fix/,
            { why: "the run was stopped before the check of the fix passed" });
        });

        it("commits a fix the gate passes after a stop in its check", async () => {
          await gateIs("passes");
          const run = await runStopped(stopsInCheck);
          expect([stop.signal.aborted, run.status, run.error]).toEqual([true, "completed", undefined]);
          expect(gitOut("show", "HEAD:feature.ts")).toBe(FIXED);
        });

        it("commits a checked fix when the stop comes after the check and the gate is skipped", async () => {
          stopAt(/feature is a string/);
          const run = await runStopped(checked, await gateIs("skipped"));
          expect([stop.signal.aborted, run.status, run.error]).toEqual([true, "completed", undefined]);
          expect(run.quickReview!.fix!.checks).toMatchObject([{ passed: true }]);
          expect(gitOut("show", "HEAD:feature.ts")).toBe(FIXED);
        });

        it("holds a fix whose check could not run after a stop in the post-task tests", async () => {
          const { skipGate } = await gateIs("skipped");
          stopAt(/Post-Task Tests/);
          await expectLeftInTree(await runStopped(reviewerFails, { skipGate }), /^The quick review fix/,
            { why: "the run was stopped before the check of the fix passed" });
        });

        const stagesItToo = (turn: ScriptedTurn): ScriptedTurn => (call) => {
          const lines = turn(call);
          git("add", "feature.ts");
          return lines;
        };

        it("leaves the version the task had staged in the index after a stop in the post-task tests", async () => {
          const { skipGate } = await gateIs("skipped");
          stopAt(/Post-Task Tests/);
          const work = autoCommit ? workCommitsIt : stagesItToo(workLeavesItUncommitted);
          await expectLeftInTree(await runStopped(reviewerFails, { skipGate, work }), /^The quick review fix/,
            { why: "the run was stopped before the check of the fix passed" });
          expect(gitOut("show", ":feature.ts")).toBe(WORK);
        });

        it.runIf(!autoCommit).each([
          ["only announced with git add -N", ["add", "-N", "feature.ts"], ""],
          ["staged empty", ["add", "feature.ts"], "feature.ts\n"],
        ])("leaves a file the task had %s as it was in the index", async (_label, add, staged) => {
          const { skipGate } = await gateIs("skipped");
          stopAt(/Post-Task Tests/);
          const work: ScriptedTurn = (call) => {
            writeFileSync(join(projectDir, "feature.ts"), "", "utf-8");
            git(...add);
            return workLeavesItUncommitted(call);
          };
          await expectLeftInTree(await runStopped(reviewerFails, { skipGate, work }), /^The quick review fix/,
            { why: "the run was stopped before the check of the fix passed" });
          expect(gitOut("ls-files", "feature.ts")).toBe("feature.ts\n");
          expect(gitOut("show", ":feature.ts")).toBe("");
          expect(gitOut("diff", "--cached", "--name-only", "--", "feature.ts")).toBe(staged);
        });

        it.each([true, false])("undoes, with no stop, a fix that crashed half way and whose check could not run (gate skipped %s)", async (skipGate) => {
          await gateIs("passes");
          const crashes: ScriptedTurn = () => {
            writeFileSync(join(projectDir, "feature.ts"), FIXED, "utf-8");
            return { lines: [initLine(FIX_SESSION)], code: 1 };
          };
          const run = await runStopped(reviewerFails, { fix: crashes, skipGate });

          expect([stop.signal.aborted, run.status, run.error]).toEqual([false, "completed", undefined]);
          const fix = run.quickReview!.fix!;
          expect(fix.undone).toMatch(/^the fix session did not finish \(.+\) and the check of the fix could not run \(.+\)$/s);
          expect([fix.held, fix.commit, fix.changedFiles]).toEqual([undefined, undefined, []]);
          expect(readFileSync(fix.undonePatch!, "utf-8")).toContain(`+${FIXED}`);
          expect(run.quickReview!.findings[0]!.outcome).toBe("deferred");
          expect(gitOut("show", "HEAD:feature.ts")).toBe(WORK);
          expect(gitOut("log", "--format=", "-p", `${run.startHead}..HEAD`)).not.toContain(FIXED.trim());
          expect(gitOut("status", "--porcelain", "--", "feature.ts")).toBe("");
        });

        describe("and a later review pass changed the fix's file", () => {
          const MIXED = "export const feature = 1; // repaired\n";
          const mixedWhy = "the full test gate failed with it and a later review pass changed the same files";

          describe("with somebody at the prompt", () => {
            const originalTTY = process.stdin.isTTY;
            /** Asks for a re-run, as "r" does; the gate's shell then cannot be started. */
            const CANNOT_START = "R";
            afterEach(() => {
              Object.defineProperty(process.stdin, "isTTY", { value: originalTTY, configurable: true });
              vi.doUnmock("node:readline");
            });
            /** The gate takes `verdicts` in turn, as the script to run; the gate prompt is answered with `answers`. */
            const runAttended = async (verdicts: string[], answers: string[]) => {
              await gateIs("passes");
              writeFileSync(join(projectDir, "gate.js"),
                'const fs = require("node:fs");\nfs.appendFileSync(".git/gate-runs", "x");\n' +
                `eval(${JSON.stringify(verdicts)}[fs.readFileSync(".git/gate-runs", "utf-8").length - 1]);\n`, "utf-8");
              git("commit", "-qam", "test: a flaky gate");
              Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
              vi.doMock("node:readline", () => ({
                createInterface: () => ({
                  question: (text: string, answer: (reply: string) => void) => {
                    if (!/\[r\]erun/.test(text)) return answer("y");
                    const reply = answers.shift()!;
                    gateCannotStart = reply === CANNOT_START;
                    answer(reply);
                  },
                  close: () => {}, on: () => {}, removeListener: () => {},
                }),
              }));
              const run = await runStopped(checked, {
                review: reviewRepairs({ "feature.ts": MIXED, "old.ts": "repaired\n" }), extra: { autonomous: false, yes: false },
              });
              expect(answers).toEqual([]);
              expect(gateRuns()).toBe(verdicts.length);
              return run;
            };
            const FAILS = "process.exit(1)";

            it("completes with both changes when a re-run passes", async () => {
              const run = await runAttended([FAILS, ""], ["r"]);
              expect([run.status, run.error]).toEqual(["completed", undefined]);
              expect(run.quickReview!.fix!.held).toBeUndefined();
              expect(gitOut("show", "HEAD:feature.ts")).toBe(MIXED);
              expect(gitOut("show", "HEAD:old.ts")).toBe("repaired\n");
            });

            it.each([
              ["aborts", [FAILS], ["a"], /^Test gate failed/],
              ["skips the gate", [FAILS], ["s"], /^The quick review fix/],
              ["asks for a re-run that cannot start", [FAILS], [CANNOT_START], /^The quick review fix/],
              ["re-runs until the attempts run out", Array<string>(5).fill(FAILS), Array<string>(5).fill("r"), /^Test gate max retry attempts/],
            ])("holds the fix when the person %s", async (_label, verdicts, answers, first) => {
              await expectLeftInTree(await runAttended(verdicts, answers), first, { why: mixedWhy, content: MIXED, isStopped: false });
            });
          });

          it("leaves the task's version in the index when the review staged its own", async () => {
            const { skipGate } = await gateIs("skipped");
            stopAt(/Post-Task Tests/);
            const run = await runStopped(checked, {
              skipGate, work: autoCommit ? workCommitsIt : stagesItToo(workLeavesItUncommitted),
              review: stagesItToo(reviewRepairs({ "feature.ts": MIXED })),
            });
            await expectLeftInTree(run, /^The quick review fix/, {
              why: "the run was stopped before any test passed with it and a later review pass changed the same files", content: MIXED,
            });
            expect(gitOut("show", ":feature.ts")).toBe(WORK);
          });

          const reviewRepairs = (edits: Record<string, string>): ScriptedTurn => (call) => {
            for (const [path, content] of Object.entries(edits)) writeFileSync(join(projectDir, path), content, "utf-8");
            const path = /(\S+[\\/]\.hench[\\/]reviews[\\/][\w-]+\.json)/.exec(call.stdin)![1]!;
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, JSON.stringify({ taskId: "task-1", fixesApplied: true, summary: "s", findings: [] }), "utf-8");
            return { lines: [initLine(WORK_SESSION), resultLine(WORK_SESSION, "Report written.")] };
          };

          it("holds it when the gate fails, and handles a repair in another file as before", async () => {
            await gateRejects("= 1;");
            const run = await runStopped(checked, { review: reviewRepairs({ "feature.ts": MIXED, "old.ts": "repaired\n" }) });
            expect(gateRuns()).toBe(1);
            await expectLeftInTree(run, /^Test gate failed/, { why: mixedWhy, content: MIXED, isStopped: false });
            expect(readFileSync(join(projectDir, "old.ts"), "utf-8")).toBe("repaired\n");
            expect(gitOut("show", "HEAD:old.ts")).toBe(autoCommit ? "repaired\n" : "old\n");
          });

          it("holds it when the gate fails after a stop during the pass", async () => {
            await gateRejects("= 1;");
            const run = await runStopped(checked, { review: stoppedSession(WORK_SESSION, { "feature.ts": MIXED }) });
            await expectLeftInTree(run, /^Test gate failed/, { why: mixedWhy, content: MIXED });
          });

          it("holds it when the gate is skipped and the stop comes during the pass", async () => {
            const { skipGate } = await gateIs("skipped");
            const run = await runStopped(checked, { skipGate, review: stoppedSession(WORK_SESSION, { "feature.ts": MIXED }) });
            await expectLeftInTree(run, /^The quick review fix/, {
              why: "the run was stopped before any test passed with it and a later review pass changed the same files", content: MIXED,
            });
          });

          it("holds it when the gate fails after a stop while it ran", async () => {
            await gateRejects("= 1;", 1_000);
            const poll = setInterval(() => {
              if (existsSync(join(projectDir, ".git", "gate-runs"))) stop.abort(new Error("interrupted"));
            }, 20);
            try {
              await expectLeftInTree(await runStopped(checked, { review: reviewRepairs({ "feature.ts": MIXED }) }), /^Test gate failed/,
                { why: mixedWhy, content: MIXED });
            } finally {
              clearInterval(poll);
            }
          });

          it("commits both when the gate passes", async () => {
            await gateIs("passes");
            const run = await runStopped(checked, { review: reviewRepairs({ "feature.ts": MIXED, "old.ts": "repaired\n" }) });
            expect([run.status, run.error]).toEqual(["completed", undefined]);
            expect(gitOut("show", "HEAD:feature.ts")).toBe(MIXED);
            expect(gitOut("show", "HEAD:old.ts")).toBe("repaired\n");
          });
        });
      });

      it("fails the task when the gate fails again without the fix", async () => {
        await gateRejects("feature");
        cli.script(workLeavesItUncommitted, reviewerSays(FINDINGS), goodFix, checked);

        const { run } = await runLoop({ quickReview: { reviews: 1 } });

        expect(gateRuns()).toBe(2);
        expect(run.status).toBe("failed");
        expect(run.error).toMatch(/^Test gate failed/);
        expect(readFileSync(join(projectDir, "feature.ts"), "utf-8")).toBe(WORK);
      });

      it("runs once and fails as before when there is no fix", async () => {
        await gateRejects("feature");
        cli.script(workLeavesItUncommitted, reviewerSays('{"findings":[],"summary":"none"}'));

        const { run } = await runLoop({ quickReview: { reviews: 1 } });

        expect(gateRuns()).toBe(1);
        expect(run.status).toBe("failed");
        expect(run.error).toMatch(/^Test gate failed/);
      });

    });

    describe("within the run's turn cap and token budget", () => {
      const withBudget = async (tokenBudget: number): Promise<void> => {
        const config = await loadConfig(henchDir);
        await saveConfig(henchDir, { ...config, tokenBudget });
        execFileSync("git", ["commit", "-qam", "test: a budget"], { cwd: projectDir, stdio: "ignore" });
      };

      it("gives the fix session the executor's turn cap", async () => {
        cli.script(workLeavesItUncommitted, reviewerSays(FINDINGS), breaks);
        await runLoop({ quickReview: { reviews: 1 }, maxTurns: 7 });
        for (const session of [cli.invocations[0]!, cli.invocations[2]!, cli.invocations[3]!]) {
          expect(session.args[session.args.indexOf("--max-turns") + 1]).toBe("7");
        }
      });

      it("starts no fix session once the budget is reached", async () => {
        await withBudget(50);
        cli.script(workLeavesItUncommitted, reviewerSays(FINDINGS));
        const { run } = await runLoop({ quickReview: { reviews: 1 } });
        expect(cli.invocations).toHaveLength(2);
        expect([run.status, run.error]).toEqual(["completed", undefined]);
        expect(run.quickReview!.fix!.notStarted).toMatch(/^Token budget exceeded: /);
      });

      it("starts no repair and no check once the fix reached it", async () => {
        await withBudget(500);
        cli.script(workLeavesItUncommitted, reviewerSays(FINDINGS), breaks);
        const { run } = await runLoop({ quickReview: { reviews: 1 } });
        expect(cli.invocations).toHaveLength(3);
        expect(run.status).toBe("completed");
        expect(run.quickReview!.fix!.repair!.error).toMatch(/^Token budget exceeded: /);
        expect(run.quickReview!.fix!.undone).toBeDefined();
      });

      it("keeps a validated fix unchecked once the fix reached it", async () => {
        await withBudget(500);
        cli.script(workLeavesItUncommitted, reviewerSays(FINDINGS),
          fixSession([{ n: 1, action: "fixed", reason: "r" }], { "feature.ts": "export const feature = 1;\n" }));
        const { run } = await runLoop({ quickReview: { reviews: 1 } });
        expect(cli.invocations).toHaveLength(3);
        expect(run.status).toBe("completed");
        expect(run.quickReview!.fix!.checks![0]!.notRun).toMatch(/^Token budget exceeded: /);
      });
    });

    it("keeps a repair that passes", async () => {
      cli.script(
        workLeavesItUncommitted, reviewerSays(FINDINGS), breaks,
        fixSession([{ n: 1, action: "fixed", reason: "again" }], { "feature.ts": "export const feature = 1;\n" }),
      );

      const { run } = await runLoop({ quickReview: { reviews: 1 } });

      const fix = run.quickReview!.fix!;
      expect(fix.undone).toBeUndefined();
      expect(fix.repair).toEqual({ after: "validation", changedFiles: ["feature.ts"] });
      expect(run.quickReview!.findings[0]).toMatchObject({ outcome: "fixed" });
      const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
      expect(git("show", "HEAD:feature.ts")).toBe("export const feature = 1;\n");
      expect(git("show", "HEAD:extra.ts")).toBe("new\n");
      // The check's CLI was not scripted and failed: the fix is kept, and the
      // record and the summary say it was not checked.
      expect(fix.checks).toEqual([{ findings: [], notRun: expect.any(String) }]);
      const { formatRunQuickReviewStatus } = await import("../../src/agent/analysis/quick-review.js");
      expect(formatRunQuickReviewStatus(run.quickReview, run.id).join("\n")).toContain("⚠ The fix was not checked: ");
    });

    /** The stage the saved run record names right now, as a dashboard would read it. */
    const savedStage = (): unknown => {
      const runs = join(henchDir, "runs");
      const file = readdirSync(runs).find((name) => /^[^.]+\.json$/.test(name))!;
      return (JSON.parse(readFileSync(join(runs, file), "utf-8")) as { quickReview?: { stage?: string } }).quickReview?.stage;
    };

    it("fixes a planted should-fix bug, has the fix alone checked, and names each stage on the saved run", async () => {
      const stages: unknown[] = [];
      const noting = (turn: ScriptedTurn): ScriptedTurn => (call) => {
        stages.push(savedStage());
        return turn(call);
      };
      cli.script(
        workLeavesItUncommitted, noting(reviewerSays(FINDINGS)),
        noting(fixSession([{ n: 1, action: "fixed", reason: "a number now" }], { "feature.ts": "export const feature = 1;\n" })),
        noting(reviewerSays('{"findings":[],"summary":"checked"}')),
      );

      const { run } = await runLoop({ quickReview: { reviews: 1 } });

      expect(cli.invocations).toHaveLength(4);
      const check = cli.invocations[3]!;
      expect(check.args[check.args.indexOf("--tools") + 1]).toBe("");
      expect(check.args).toEqual(expect.arrayContaining(["--strict-mcp-config", "--setting-sources=", "--no-session-persistence"]));
      expect(check.args).not.toContain("--resume");
      expect(check.args.join("\n")).toContain("You are checking a fix.");
      expect(check.args[check.args.indexOf("--model") + 1]).toBe(run.quickReview!.model);
      expect(check.stdin).toContain("1. [medium/should-fix] feature is a string");
      // The work is not committed, and still only the fix's own change is shown.
      expect(check.stdin).toContain("-export const feature = 'quick';\n+export const feature = 1;");
      expect(check.stdin).not.toContain("/dev/null");

      expect([run.status, run.error]).toEqual(["completed", undefined]);
      expect(run.quickReview!.findings.map((f) => f.outcome)).toEqual(["fixed"]);
      expect(run.quickReview!.fix!.checks).toEqual([{ findings: [], passed: true }]);
      expect(run.quickReview!.spend).toMatchObject({ turns: 2, input: 100, output: 10 });
      expect(stages).toEqual(["reviewing", "fixing", "checking"]);
      expect(savedStage()).toBeUndefined();
      expect(execFileSync("git", ["show", "HEAD:feature.ts"], { cwd: projectDir, encoding: "utf-8" })).toBe("export const feature = 1;\n");
    });

    it("repairs once what the check calls must-fix, and undoes the fix when the second check still does", async () => {
      const mustFix = reviewerSays(JSON.stringify({ findings: [{ title: "feature lost its export", location: "feature.ts",
        severity: "high", verdict: "must-fix", scenario: "import { feature } -> undefined" }], summary: "s" }));
      cli.script(
        workLeavesItUncommitted, reviewerSays(FINDINGS),
        fixSession([{ n: 1, action: "fixed", reason: "r" }], { "feature.ts": "const feature = 1;\n" }), mustFix,
        fixSession([{ n: 1, action: "fixed", reason: "r2" }], { "feature.ts": "const feature = 2;\n" }), mustFix,
      );

      const { run } = await runLoop({ quickReview: { reviews: 1 } });

      expect(cli.invocations).toHaveLength(6);
      // Work, reviewer, fix, check, repair, second check.
      expect(cacheSettings(cli.invocations)).toEqual([{}, CACHE_OFF, CACHE_5M, CACHE_OFF, CACHE_5M, CACHE_OFF]);
      const repair = cli.invocations[4]!;
      expect(repair.args).toEqual(expect.arrayContaining(["--resume", FIX_SESSION]));
      expect(repair.stdin).toContain("1. [high/must-fix] feature lost its export");
      expect(repair.stdin).not.toContain("feature is a string");
      // The second check sees the fix and its repair as one change.
      expect(cli.invocations[5]!.stdin).toContain("-export const feature = 'quick';\n+const feature = 2;");

      expect([run.status, run.error]).toEqual(["completed", undefined]);
      expect(run.quickReview!.fix!.undone).toMatch(/^the check of the fix and its repair found 1 must-fix/);
      expect(run.quickReview!.findings.map((f) => f.outcome)).toEqual(["deferred", "dropped", "dropped"]);
      expect(execFileSync("git", ["show", "HEAD:feature.ts"], { cwd: projectDir, encoding: "utf-8" })).toBe(WORK);
    });
  });

  it("says the fix session could not start, with the wrapper's reason, when the CLI printed only a diagnostic", async () => {
    const preflightFails: ScriptedTurn = () => ({ lines: ["Authentication preflight failed"], code: 1 });
    cli.script(workWritesNewFile, reviewerSays(FINDINGS), preflightFails);

    const { run } = await runLoop({ quickReview: { reviews: 1 } });

    expect(run.status).toBe("completed");
    expect(run.quickReview!.fix!.notStarted).toMatch(/Authentication preflight failed/);
    expect(run.quickReview!.findings[0]!.reason).toMatch(/^the fix session could not start: .*Authentication preflight failed/);
  });

  it("settles nothing from a draft answer when the fix session failed, and commits its edit once the check passed", async () => {
    const failsAfterADraft: ScriptedTurn = () => {
      writeFileSync(join(projectDir, "feature.ts"), "export const feature = 1;\n", "utf-8");
      return {
        lines: [
          initLine(FIX_SESSION),
          textLine(FIX_SESSION, '{"results":[{"n":1,"action":"fixed","reason":"added the guard"}]}'),
        ],
        code: 1,
      };
    };
    cli.script(workWritesNewFile, reviewerSays(FINDINGS), failsAfterADraft, checkPasses);

    const { run } = await runLoop({ quickReview: { reviews: 1 } });
    const quick = run.quickReview!;

    expect(quick.findings[0]).toMatchObject({ outcome: "deferred" });
    expect(quick.findings[0]!.reason).toMatch(/^the fix session's answer could not be read/);
    expect(quick.fix!.changedFiles).toEqual(["feature.ts"]);
    expect(quick.fix!.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("settles nothing from a draft when the fix session's turn never finished, and commits its edit once the check passed", async () => {
    const endsMidTurn: ScriptedTurn = () => {
      writeFileSync(join(projectDir, "feature.ts"), "export const feature = 1;\n", "utf-8");
      const draft = '{"results":[{"n":1,"action":"fixed","reason":"added the guard"}]}';
      return {
        lines: [
          initLine(FIX_SESSION),
          textLine(FIX_SESSION, draft),
          toolUseLine(FIX_SESSION, "ScheduleWakeup", { reason: "wait for the check" }),
          resultLine(FIX_SESSION, draft),
        ],
      };
    };
    cli.script(workWritesNewFile, reviewerSays(FINDINGS), endsMidTurn, checkPasses);

    const { run } = await runLoop({ quickReview: { reviews: 1 } });
    const quick = run.quickReview!;

    expect(quick.findings[0]).toMatchObject({ outcome: "deferred" });
    expect(quick.findings[0]!.reason).toMatch(/^the fix session's answer could not be read: .*before its turn finished/);
    expect(quick.fix!.changedFiles).toEqual(["feature.ts"]);
    expect(quick.fix!.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("settles nothing from a draft when the fix session's stream ends with no result event, and commits its edit once the check passed", async () => {
    const endsEarly: ScriptedTurn = () => {
      writeFileSync(join(projectDir, "feature.ts"), "export const feature = 1;\n", "utf-8");
      return {
        lines: [
          initLine(FIX_SESSION),
          textLine(FIX_SESSION, '{"results":[{"n":1,"action":"fixed","reason":"added the guard"}]}'),
          toolUseLine(FIX_SESSION, "Read", { file_path: "feature.ts" }),
        ],
      };
    };
    cli.script(workWritesNewFile, reviewerSays(FINDINGS), endsEarly, checkPasses);

    const { run } = await runLoop({ quickReview: { reviews: 1 } });
    const quick = run.quickReview!;

    expect(quick.findings[0]).toMatchObject({ outcome: "deferred" });
    expect(quick.findings[0]!.reason).toMatch(/^the fix session's answer could not be read: .*without a final result/);
    expect(quick.fix!.changedFiles).toEqual(["feature.ts"]);
    expect(quick.fix!.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("starts no fix session on a tree that held changes before the run, defers the findings and says why", async () => {
    writeFileSync(join(projectDir, "notes.md"), "the operator's notes\n", "utf-8");
    cli.script(workWritesNewFile, reviewerSays(FINDINGS));

    const { run } = await runLoop({ quickReview: { reviews: 1 }, allowDirty: true });

    // The work session and the reviewer: no fix session.
    expect(cli.invocations).toHaveLength(2);
    expect(run.quickReview!.fix!.notStarted).toMatch(/held changes from before the run \(--allow-dirty\)/);
    expect(run.quickReview!.fix!.changedFiles).toEqual([]);
    expect(run.quickReview!.findings[0]).toMatchObject({ outcome: "deferred" });
    expect(run.quickReview!.findings[0]!.reason).toMatch(/^the fix session could not start: the tree held changes from before the run/);
    const { formatRunQuickReviewStatus } = await import("../../src/agent/analysis/quick-review.js");
    expect(formatRunQuickReviewStatus(run.quickReview, run.id).join("\n"))
      .toMatch(/could not start: the tree held changes from before the run \(--allow-dirty\).*1 finding\(s\) are deferred/);
    const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
    expect(git("status", "--porcelain", "--", "notes.md")).toBe("?? notes.md\n");
  });

  it("still starts the fix session when only the PRD was changed before the run", async () => {
    // Another change being planned, as the operator's open `ndx plan` leaves it.
    mkdirSync(join(rexDir, "changes", "another-change"), { recursive: true });
    writeFileSync(join(rexDir, "changes", "another-change", "index.md"), "# Another change\n", "utf-8");
    cli.script(
      workWritesNewFile, reviewerSays(FINDINGS),
      fixSession([{ n: 1, action: "skipped", reason: "a string is intended" }]),
    );

    const { run } = await runLoop({ quickReview: { reviews: 1 }, allowDirty: true });

    expect(cli.invocations).toHaveLength(3);
    expect(run.quickReview!.fix!.notStarted).toBeUndefined();
    expect(run.quickReview!.findings[0]).toMatchObject({ outcome: "dropped" });
  });

  it("completes the task, defers the findings and says the fix session could not start when its CLI fails at startup", async () => {
    // No turn scripted for the fix: the CLI exits 1 before any session, turn or edit.
    cli.script(workWritesNewFile, reviewerSays(FINDINGS));

    const { run } = await runLoop({ quickReview: { reviews: 1 } });

    expect(run.status).toBe("completed");
    expect(run.quickReview!.findings[0]).toMatchObject({ outcome: "deferred" });
    expect(run.quickReview!.findings[0]!.reason).toMatch(/^the fix session could not start: /);
    expect(run.quickReview!.fix).toMatchObject({ changedFiles: [] });
    expect(run.quickReview!.fix!.notStarted).toBeDefined();
    expect(run.quickReview!.fix!.commit).toBeUndefined();
    const { formatRunQuickReviewStatus } = await import("../../src/agent/analysis/quick-review.js");
    expect(formatRunQuickReviewStatus(run.quickReview, run.id).join("\n")).toMatch(/fix session \(claude, .*\) could not start/);
  });

  it("keeps a lost answer apart from a startup failure once a session has begun", async () => {
    const sessionWithNoAnswer: ScriptedTurn = () => ({
      lines: [initLine(FIX_SESSION), { type: "result", subtype: "error_during_execution", session_id: FIX_SESSION, is_error: true, result: "" }],
      code: 1,
    });
    cli.script(workWritesNewFile, reviewerSays(FINDINGS), sessionWithNoAnswer);

    const { run } = await runLoop({ quickReview: { reviews: 1 } });

    expect(run.status).toBe("completed");
    expect(run.quickReview!.fix!.notStarted).toBeUndefined();
    expect(run.quickReview!.findings[0]!.reason).toMatch(/^the fix session's answer could not be read/);
  });

  it("tells a self-mode review that resumes the work session which files the fix changed", async () => {
    let reviewBrief = "";
    let resumed = false;
    const selfReviewWritesReport: ScriptedTurn = (call) => {
      reviewBrief = call.stdin;
      resumed = call.args.includes("--resume");
      const path = /(\S+[\\/]\.hench[\\/]reviews[\\/][\w-]+\.json)/.exec(call.stdin)![1]!;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify({ taskId: "task-1", fixesApplied: false, summary: "s", findings: [] }), "utf-8");
      return { lines: [initLine(WORK_SESSION), resultLine(WORK_SESSION, "Report written.")] };
    };
    cli.script(
      workWritesNewFile, reviewerSays(FINDINGS),
      fixSession([{ n: 1, action: "fixed", reason: "r" }], { "feature.ts": "export const feature = 1;\n" }),
      reviewerSays('{"findings":[],"summary":"checked"}'),
      selfReviewWritesReport,
    );

    const { run } = await runLoop({ quickReview: { reviews: 1 }, reviewPass: true });

    expect(resumed).toBe(true);
    // The review pass, like the work session, keeps the default prompt cache.
    expect(cacheSettings(cli.invocations)).toEqual([{}, CACHE_OFF, CACHE_5M, CACHE_OFF, {}]);
    expect(reviewBrief).toContain("## Changed after the work session ended");
    expect(reviewBrief).toContain("Nothing in this conversation shows those edits");
    expect(reviewBrief).toContain("- feature.ts\n");
    expect(run.status).toBe("completed");
    expect(run.quickReview!.fix!.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("commits the task's work when the fix removed an untracked file the work had created", async () => {
    const config = await loadConfig(henchDir);
    await saveConfig(henchDir, { ...config, autoCommit: false });
    execFileSync("git", ["commit", "-qam", "test: commit-prompt path"], { cwd: projectDir, stdio: "ignore" });
    const workLeavesTwoNewFiles: ScriptedTurn = () => {
      writeFileSync(join(projectDir, "feature.ts"), "export const feature = 'quick';\n", "utf-8");
      writeFileSync(join(projectDir, "debug.ts"), "console.log('stray');\n", "utf-8");
      writeFileSync(join(projectDir, ".hench-commit-msg.txt"), "feat: the feature\n", "utf-8");
      return { lines: [initLine(WORK_SESSION), resultLine(WORK_SESSION, "Done.")] };
    };
    const fixRemovesDebug: ScriptedTurn = (call) => {
      rmSync(join(projectDir, "debug.ts"));
      return fixSession([{ n: 1, action: "fixed", reason: "removed the stray file" }])(call);
    };
    cli.script(workLeavesTwoNewFiles, reviewerSays(FINDINGS), fixRemovesDebug);

    const { run } = await runLoop({ quickReview: { reviews: 1 } });

    // The disappearance stays on the fix record...
    expect(run.quickReview!.fix!.changedFiles).toEqual(["debug.ts"]);
    // ...and does not stop the task's commit.
    expect([run.status, run.error]).toEqual(["completed", undefined]);
    const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
    expect(git("show", "--name-only", "--format=", "HEAD").trim().split("\n")).toContain("feature.ts");
    expect(git("status", "--porcelain", "--", "feature.ts", "debug.ts")).toBe("");
    expect(git("log", "--all", "--format=%H", "--", "debug.ts")).toBe("");
  });

  describe("on Codex", () => {
    beforeEach(() => {
      writeFileSync(join(projectDir, ".n-dx.json"), JSON.stringify({ llm: { vendor: "codex" } }), "utf-8");
      execFileSync("git", ["add", ".n-dx.json"], { cwd: projectDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-qm", "test: codex"], { cwd: projectDir, stdio: "ignore" });
      // The reviewers are not under test here: they answer with the findings.
      vi.doMock("../../src/agent/lifecycle/quick-reviewer-call.js", async (importOriginal) => ({
        ...(await importOriginal<typeof import("../../src/agent/lifecycle/quick-reviewer-call.js")>()),
        createQuickReviewer: () => async () => ({ text: FINDINGS }),
      }));
    });
    afterEach(() => {
      vi.doUnmock("../../src/agent/lifecycle/quick-reviewer-call.js");
    });

    const codexWork: ScriptedTurn = () => {
      writeFileSync(join(projectDir, "feature.ts"), "export const feature = 'quick';\n", "utf-8");
      execFileSync("git", ["add", "feature.ts"], { cwd: projectDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-qm", "feat: the feature"], { cwd: projectDir, stdio: "ignore" });
      return { lines: [
        { type: "thread.started", thread_id: "thread-work" },
        { type: "turn.started" },
        { type: "item.completed", item: { id: "item_0", type: "agent_message", text: "Done." } },
        { type: "turn.completed", usage: { input_tokens: 100, cached_input_tokens: 0, output_tokens: 10 } },
      ] };
    };

    /** The events `codex exec --json` prints for a fix: a patch, its answer, then (unless cut) the turn's end. */
    const codexFix = (turnCompletes: boolean): ScriptedTurn => () => {
      writeFileSync(join(projectDir, "feature.ts"), "export const feature = 1;\n", "utf-8");
      const change = { path: join(projectDir, "feature.ts"), kind: "update" };
      return { lines: [
        { type: "thread.started", thread_id: "thread-fix" },
        { type: "turn.started" },
        { type: "item.started", item: { id: "item_0", type: "file_change", changes: [change], status: "in_progress" } },
        { type: "item.completed", item: { id: "item_0", type: "file_change", changes: [change], status: "completed" } },
        { type: "item.completed", item: { id: "item_1", type: "agent_message",
          text: JSON.stringify({ results: [{ n: 1, action: "fixed", reason: "feature is a number now" }] }) } },
        ...(turnCompletes
          ? [{ type: "turn.completed", usage: { input_tokens: 700, cached_input_tokens: 0, output_tokens: 70 } }]
          : []),
      ] };
    };

    it("settles the findings from a fix session whose turn completes", async () => {
      cli.script(codexWork, codexFix(true));

      const { run } = await runLoop({ quickReview: { reviews: 1 } });
      const quick = run.quickReview!;

      expect(cli.invocations).toHaveLength(2);
      expect(cli.invocations[1]!.args).not.toContain("resume");
      expect(cacheSettings(cli.invocations)).toEqual([{}, {}]);
      expect(quick.fix).toMatchObject({ vendor: "codex", changedFiles: ["feature.ts"] });
      expect(quick.fix!.error).toBeUndefined();
      expect(quick.findings[0]).toMatchObject({ outcome: "fixed", reason: "feature is a number now" });
      expect(quick.fix!.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(quick.fix!.spend).toMatchObject({ input: 700, output: 70 });
    });

    it("undoes what a fix staged and renamed: index and files are as the task left them", async () => {
      // Validation notes the index it sees, and fails while feature.ts says BROKEN.
      writeFileSync(
        join(projectDir, "validate.js"),
        'const fs = require("node:fs");\n' +
          'const index = require("node:child_process").execFileSync("git", ["ls-files", "--stage"], { encoding: "utf-8" });\n' +
          'fs.appendFileSync(".git/index-seen", JSON.stringify(index) + "\\n");\n' +
          'if (fs.readFileSync("feature.ts", "utf-8").includes("BROKEN")) process.exit(1);\n',
        "utf-8",
      );
      writeFileSync(join(projectDir, "old.ts"), "old\n", "utf-8");
      const rexConfigPath = join(rexDir, "config.json");
      const rexConfig = JSON.parse(readFileSync(rexConfigPath, "utf-8")) as Record<string, unknown>;
      writeFileSync(rexConfigPath, JSON.stringify({ ...rexConfig, test: "node validate.js" }), "utf-8");
      await saveConfig(henchDir, { ...(await loadConfig(henchDir)), autoCommit: false });
      execFileSync("git", ["add", "-A"], { cwd: projectDir, stdio: "ignore" });
      execFileSync("git", ["commit", "-qm", "test: validation"], { cwd: projectDir, stdio: "ignore" });

      const turn = (thread: string, text: string) => ({ lines: [
        { type: "thread.started", thread_id: thread },
        { type: "turn.started" },
        { type: "item.completed", item: { id: "item_0", type: "agent_message", text } },
        { type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 1 } },
      ] });
      const answer = JSON.stringify({ results: [{ n: 1, action: "fixed", reason: "r" }] });
      cli.script(
        () => {
          writeFileSync(join(projectDir, "feature.ts"), "the task's work\n", "utf-8");
          writeFileSync(join(projectDir, ".hench-commit-msg.txt"), "feat: the feature\n", "utf-8");
          return turn("thread-work", "Done.");
        },
        () => {
          writeFileSync(join(projectDir, "feature.ts"), "BROKEN\n", "utf-8");
          execFileSync("git", ["add", "feature.ts"], { cwd: projectDir, stdio: "ignore" });
          execFileSync("git", ["mv", "old.ts", "renamed.ts"], { cwd: projectDir, stdio: "ignore" });
          return turn("thread-fix", answer);
        },
        () => turn("thread-fix", answer),
      );

      const { run } = await runLoop({ quickReview: { reviews: 1 } });

      expect([run.status, run.error]).toEqual(["completed", undefined]);
      expect(run.quickReview!.fix!.undone).toBeDefined();
      const seen = readFileSync(join(projectDir, ".git", "index-seen"), "utf-8").trim().split("\n");
      // The task's work, the bad fix, the restored tree, and the post-task tests.
      expect(seen).toHaveLength(4);
      expect(seen[1]).toContain("renamed.ts");
      expect(seen[2]).toBe(seen[0]);
      const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
      expect(git("show", "HEAD:feature.ts")).toBe("the task's work\n");
      expect(git("ls-tree", "--name-only", "HEAD", "old.ts", "renamed.ts")).toBe("old.ts\n");
      expect(git("status", "--porcelain", "--", "feature.ts", "old.ts", "renamed.ts")).toBe("");
    });

    it.each([true, false])("undoes a fix that committed by committing the task's work again, unless it rewrote HEAD (follows %s)", async (follows) => {
      const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
      writeFileSync(join(projectDir, "validate.js"),
        'if (require("node:fs").readFileSync("feature.ts", "utf-8").includes("BROKEN")) process.exit(1);\n', "utf-8");
      const rexConfigPath = join(rexDir, "config.json");
      const rexConfig = JSON.parse(readFileSync(rexConfigPath, "utf-8")) as Record<string, unknown>;
      writeFileSync(rexConfigPath, JSON.stringify({ ...rexConfig, test: "node validate.js" }), "utf-8");
      git("add", "-A");
      git("commit", "-qm", "test: validation");
      cli.script(codexWork, (call) => {
        const turn = codexFix(true)(call);
        writeFileSync(join(projectDir, "feature.ts"), "BROKEN\n", "utf-8");
        git("commit", "-qam", "fix: mine", ...(follows ? [] : ["--amend"]));
        return turn;
      }, () => ({ lines: [
        { type: "thread.started", thread_id: "thread-fix" },
        { type: "turn.started" },
        { type: "item.completed", item: { id: "item_0", type: "agent_message", text: '{"results":[]}' } },
        { type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 1 } },
      ] }));

      const { run } = await runLoop({ quickReview: { reviews: 1 } });

      const fix = run.quickReview!.fix!;
      if (follows) {
        expect([run.status, run.error]).toEqual(["completed", undefined]);
        expect(fix.error).toMatch(/^it committed \(HEAD moved/);
        expect(fix.undone).toBeDefined();
        expect(git("show", "HEAD:feature.ts")).toBe("export const feature = 'quick';\n");
      } else {
        expect(run.status).toBe("failed");
        expect(fix.held!.reason).toMatch(/which does not follow it/);
        expect(git("show", "HEAD:feature.ts")).toBe("BROKEN\n");
        const { formatRunQuickReviewStatus } = await import("../../src/agent/analysis/quick-review.js");
        const printed = vi.mocked(console.log).mock.calls.flat().join("\n");
        for (const text of [printed, formatRunQuickReviewStatus(run.quickReview, run.id).join("\n"), run.error!]) {
          expect(text).toContain("Look for the fix in the last commit, the index and the working tree.");
          expect(text).not.toMatch(/not committed|in the tree/);
        }
      }
    });

    it("settles none when the fix session's turn never completes, and commits its edit once the check passed", async () => {
      cli.script(codexWork, codexFix(false));

      const { run } = await runLoop({ quickReview: { reviews: 1 } });
      const quick = run.quickReview!;

      expect(quick.findings[0]).toMatchObject({ outcome: "deferred" });
      expect(quick.findings[0]!.reason).toMatch(/^the fix session's answer could not be read/);
      expect(quick.fix!.changedFiles).toEqual(["feature.ts"]);
      expect(quick.fix!.commit).toMatch(/^[0-9a-f]{40}$/);
    });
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

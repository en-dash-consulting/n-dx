import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanupProjectDir } from "../helpers/index.js";
import {
  createScriptedClaudeCli,
  setupScriptedProject,
  initLine,
  toolUseLine,
  textLine,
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
  /** What the managed-settings check reports; this machine's own settings never reach the test. */
  let managedHooks: string | undefined;

  beforeEach(async () => {
    vi.resetModules();
    managedHooks = undefined;
    vi.doMock("../../src/agent/lifecycle/claude-managed-hooks.js", () => ({
      claudeManagedHooks: async () => managedHooks,
    }));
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
    vi.doUnmock("../../src/agent/lifecycle/claude-managed-hooks.js");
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

  it("leaves a file the operator staged before the run out of the task's commit, still staged", async () => {
    const config = await loadConfig(henchDir);
    await saveConfig(henchDir, { ...config, autoCommit: false });
    writeFileSync(join(projectDir, "notes.md"), "the operator's notes\n", "utf-8");
    execFileSync("git", ["add", "-A"], { cwd: projectDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-qm", "test: commit-prompt path"], { cwd: projectDir, stdio: "ignore" });
    writeFileSync(join(projectDir, "notes.md"), "the operator's notes, staged\n", "utf-8");
    execFileSync("git", ["add", "notes.md"], { cwd: projectDir, stdio: "ignore" });
    const workLeavesItUncommitted: ScriptedTurn = () => {
      writeFileSync(join(projectDir, "feature.ts"), "export const feature = 'quick';\n", "utf-8");
      writeFileSync(join(projectDir, ".hench-commit-msg.txt"), "feat: the feature\n", "utf-8");
      return { lines: [initLine(WORK_SESSION), resultLine(WORK_SESSION, "Done.")] };
    };
    cli.script(
      workLeavesItUncommitted, reviewerSays(FINDINGS),
      fixSession([{ n: 1, action: "fixed", reason: "r" }], { "feature.ts": "export const feature = 1;\n" }),
    );

    const { run } = await runLoop({ quickReview: { reviews: 1 }, allowDirty: true });

    const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
    expect(git("log", "-1", "--format=%s")).toMatch(/^feat: the feature/);
    const committed = git("show", "--name-only", "--format=", "HEAD").trim().split("\n");
    expect(committed).toContain("feature.ts");
    expect(committed).not.toContain("notes.md");
    expect(git("show", "HEAD:feature.ts")).toBe("export const feature = 1;\n");
    expect(git("status", "--porcelain", "--", "notes.md", "feature.ts")).toBe("M  notes.md\n");
    expect(git("diff", "--cached", "--", "notes.md")).toContain("+the operator's notes, staged");
    expect(run.quickReview!.fix).toMatchObject({ changedFiles: ["feature.ts"] });
  });

  it("commits through hench, not the executor, when the operator changed a file before an autoCommit run", async () => {
    // The scripted project runs with autoCommit on. The operator's edit to a
    // file the task also changes would ride in any commit the executor made.
    writeFileSync(join(projectDir, "shared.ts"), "export const a = 1;\n", "utf-8");
    execFileSync("git", ["add", "shared.ts"], { cwd: projectDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-qm", "test: shared"], { cwd: projectDir, stdio: "ignore" });
    writeFileSync(join(projectDir, "shared.ts"), "export const a = 1; // the operator's\n", "utf-8");
    execFileSync("git", ["add", "shared.ts"], { cwd: projectDir, stdio: "ignore" });
    const work: ScriptedTurn = () => {
      writeFileSync(join(projectDir, "shared.ts"), "export const a = 1; // the operator's\nexport const b = 2;\n", "utf-8");
      writeFileSync(join(projectDir, "feature.ts"), "export const feature = 1;\n", "utf-8");
      execFileSync("git", ["add", "--", "feature.ts"], { cwd: projectDir, stdio: "ignore" });
      writeFileSync(join(projectDir, ".hench-commit-msg.txt"), "feat: the feature\n", "utf-8");
      return { lines: [initLine(WORK_SESSION), resultLine(WORK_SESSION, "Done.")] };
    };
    cli.script(work);

    const { run } = await runLoop({ allowDirty: true });

    // The executor was told to leave the commit to hench.
    const told = JSON.stringify(cli.invocations[0]);
    expect(told).toContain("Do NOT run `git commit`");
    expect(told).not.toContain("Commit your work with git");
    // Hench cannot split the task's edit from the operator's in one file, so
    // it commits neither and says so, rather than take the operator's.
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/still uncommitted\.\n\s+shared\.ts/);
    const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
    expect(git("log", "-1", "--format=%s").trim()).toBe("test: shared");
    expect(git("diff", "--cached", "--", "shared.ts")).toContain("+export const a = 1; // the operator's");
  });

  it("leaves both sides of a rename the operator staged before the run out of the task's commit", async () => {
    const config = await loadConfig(henchDir);
    await saveConfig(henchDir, { ...config, autoCommit: false });
    writeFileSync(join(projectDir, "notes.md"), "the operator's notes\n", "utf-8");
    execFileSync("git", ["add", "-A"], { cwd: projectDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-qm", "test: commit-prompt path"], { cwd: projectDir, stdio: "ignore" });
    execFileSync("git", ["mv", "notes.md", "archive.md"], { cwd: projectDir, stdio: "ignore" });
    const workLeavesItUncommitted: ScriptedTurn = () => {
      writeFileSync(join(projectDir, "feature.ts"), "export const feature = 'quick';\n", "utf-8");
      writeFileSync(join(projectDir, ".hench-commit-msg.txt"), "feat: the feature\n", "utf-8");
      return { lines: [initLine(WORK_SESSION), resultLine(WORK_SESSION, "Done.")] };
    };
    cli.script(
      workLeavesItUncommitted, reviewerSays(FINDINGS),
      fixSession([{ n: 1, action: "fixed", reason: "r" }], { "feature.ts": "export const feature = 1;\n" }),
    );

    await runLoop({ quickReview: { reviews: 1 }, allowDirty: true });

    const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
    expect(git("log", "-1", "--format=%s")).toMatch(/^feat: the feature/);
    const committed = git("show", "--name-only", "--format=", "HEAD").trim().split("\n");
    expect(committed).toContain("feature.ts");
    expect(committed).not.toContain("notes.md");
    expect(committed).not.toContain("archive.md");
    expect(git("status", "--porcelain", "--", "notes.md", "archive.md")).toBe("R  notes.md -> archive.md\n");
  });

  it("commits the fix on its own beside the operator's dirt when the work was committed before the commit prompt", async () => {
    // The commit-prompt path, with the work already committed and no message
    // left, as after the commit-message watcher has committed it.
    const config = await loadConfig(henchDir);
    await saveConfig(henchDir, { ...config, autoCommit: false });
    execFileSync("git", ["commit", "-qam", "test: commit-prompt path"], { cwd: projectDir, stdio: "ignore" });
    writeFileSync(join(projectDir, "notes.md"), "the operator's notes\n", "utf-8");
    cli.script(
      workWritesNewFile, reviewerSays(FINDINGS),
      fixSession([{ n: 1, action: "fixed", reason: "r" }], { "feature.ts": "export const feature = 1;\n" }),
    );

    const { run } = await runLoop({ quickReview: { reviews: 1 }, allowDirty: true });
    const fix = run.quickReview!.fix!;

    const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
    expect(fix.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(git("show", "--name-only", "--format=", fix.commit!).trim().split("\n")).toEqual(["feature.ts"]);
    expect(git("status", "--porcelain", "--", "feature.ts")).toBe("");
    // The operator's dirt still fails the run, and nothing took it.
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/notes\.md/);
    expect(run.error).not.toMatch(/feature\.ts/);
    expect(git("status", "--porcelain", "--", "notes.md")).toBe("?? notes.md\n");
  });

  it("says the fix session could not start, with the wrapper's reason, when the CLI printed only a diagnostic", async () => {
    const preflightFails: ScriptedTurn = () => ({ lines: ["Authentication preflight failed"], code: 1 });
    cli.script(workWritesNewFile, reviewerSays(FINDINGS), preflightFails);

    const { run } = await runLoop({ quickReview: { reviews: 1 } });

    expect(run.status).toBe("completed");
    expect(run.quickReview!.fix!.notStarted).toMatch(/Authentication preflight failed/);
    expect(run.quickReview!.findings[0]!.reason).toMatch(/^the fix session could not start: .*Authentication preflight failed/);
  });

  it("settles nothing from a draft answer when the fix session failed, and still commits its edit", async () => {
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
    cli.script(workWritesNewFile, reviewerSays(FINDINGS), failsAfterADraft);

    const { run } = await runLoop({ quickReview: { reviews: 1 } });
    const quick = run.quickReview!;

    expect(quick.findings[0]).toMatchObject({ outcome: "deferred" });
    expect(quick.findings[0]!.reason).toMatch(/^the fix session's answer could not be read/);
    expect(quick.fix!.changedFiles).toEqual(["feature.ts"]);
    expect(quick.fix!.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("settles nothing from a draft when the fix session's turn never finished, and still commits its edit", async () => {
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
    cli.script(workWritesNewFile, reviewerSays(FINDINGS), endsMidTurn);

    const { run } = await runLoop({ quickReview: { reviews: 1 } });
    const quick = run.quickReview!;

    expect(quick.findings[0]).toMatchObject({ outcome: "deferred" });
    expect(quick.findings[0]!.reason).toMatch(/^the fix session's answer could not be read: .*before its turn finished/);
    expect(quick.fix!.changedFiles).toEqual(["feature.ts"]);
    expect(quick.fix!.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("settles nothing from a draft when the fix session's stream ends with no result event, and still commits its edit", async () => {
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
    cli.script(workWritesNewFile, reviewerSays(FINDINGS), endsEarly);

    const { run } = await runLoop({ quickReview: { reviews: 1 } });
    const quick = run.quickReview!;

    expect(quick.findings[0]).toMatchObject({ outcome: "deferred" });
    expect(quick.findings[0]!.reason).toMatch(/^the fix session's answer could not be read: .*without a final result/);
    expect(quick.fix!.changedFiles).toEqual(["feature.ts"]);
    expect(quick.fix!.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("does not start the fix session when managed Claude settings define hooks, and defers the findings", async () => {
    managedHooks = "the managed Claude settings in /managed/managed-settings.json define hooks, which run commands";
    cli.script(workWritesNewFile, reviewerSays(FINDINGS));

    const { run } = await runLoop({ quickReview: { reviews: 1 } });

    expect(cli.invocations).toHaveLength(2);
    expect(run.status).toBe("completed");
    expect(run.quickReview!.fix!.notStarted).toMatch(/cannot be kept from running commands: .*define hooks/);
    expect(run.quickReview!.findings[0]).toMatchObject({ outcome: "deferred" });
    expect(run.quickReview!.findings[0]!.reason).toMatch(/^the fix session could not start: /);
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

  it("commits the fix's own files without the operator's when pre-run dirt fails the run, and tells the self-review about both", async () => {
    writeFileSync(join(projectDir, "notes.md"), "the operator's notes\n", "utf-8");
    let reviewBrief = "";
    const selfReviewWritesReport: ScriptedTurn = (call) => {
      reviewBrief = call.stdin;
      // Told the fix touched notes.md, the reviewer corrects it further.
      writeFileSync(join(projectDir, "notes.md"), "the operator's notes, edited by the reviewer\n", "utf-8");
      const path = /(\S+[\\/]\.hench[\\/]reviews[\\/][\w-]+\.json)/.exec(call.stdin)![1]!;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify({ taskId: "task-1", fixesApplied: true, summary: "s", findings: [] }), "utf-8");
      return { lines: [initLine(WORK_SESSION), resultLine(WORK_SESSION, "Report written.")] };
    };
    cli.script(
      workWritesNewFile, reviewerSays(FINDINGS),
      fixSession([{ n: 1, action: "fixed", reason: "r" }], {
        "feature.ts": "export const feature = 1;\n",
        "notes.md": "the operator's notes, edited by the fix\n",
      }),
      selfReviewWritesReport,
    );

    const { run } = await runLoop({ quickReview: { reviews: 1 }, allowDirty: true, reviewPass: true });
    const fix = run.quickReview!.fix!;

    expect(fix.changedFiles).toEqual(["feature.ts"]);
    expect(fix.preRunDirtyFiles).toEqual(["notes.md"]);

    // The resumed reviewer is told about every file the fix touched.
    expect(reviewBrief).toContain("## Changed after the work session ended");
    expect(reviewBrief).toContain("- feature.ts\n- notes.md");
    // Its edit to the operator's file is no repair: no commit of the run takes it.
    expect(run.review?.repairedFiles ?? []).not.toContain("notes.md");

    // The run still fails for the operator's leftover file, and only for it...
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/notes\.md/);
    expect(run.error).not.toMatch(/feature\.ts/);
    // ...but the fix landed in its own commit, without the operator's file.
    const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
    expect(fix.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(git("show", "--name-only", "--format=", fix.commit!).trim().split("\n")).toEqual(["feature.ts"]);
    expect(git("status", "--porcelain", "--", "feature.ts")).toBe("");
    expect(git("log", "--all", "--format=%H", "--", "notes.md")).toBe("");
    expect(git("status", "--porcelain", "--", "notes.md")).toBe("?? notes.md\n");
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

  it("starts no reviewer when quick review is off", async () => {
    cli.script(workWritesNewFile);

    const { run } = await runLoop();

    expect(cli.invocations).toHaveLength(1);
    expect(run.error).toBeUndefined();
    expect(run.status).toBe("completed");
    expect(run.quickReview).toBeUndefined();
  });
});

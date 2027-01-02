import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import {
  chmodSync, existsSync, lstatSync, mkdtempSync, readFileSync, readlinkSync, realpathSync,
  renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { cleanupProjectDir, commitGitFixtureBaseline, RM_RETRY } from "../helpers/index.js";
import {
  createScriptedClaudeCli,
  setupScriptedProject,
  initLine,
  resultLine,
  type ScriptedClaudeCli,
  type ScriptedTurn,
} from "../helpers/scripted-claude-cli.js";
import { loadConfig, saveConfig } from "../../src/store/config.js";
import type { RunRecord } from "../../src/schema/index.js";

/**
 * `--keep-unsaved`: a run that starts over a person's unsaved files commits
 * none of them, leaves each as it was in the folder and in git's index, and
 * fails when one was touched. Whole runs in a real repository with a
 * stand-in agent.
 */

const SESSION = "sess-keep-unsaved";
const posix = process.platform !== "win32";

/** Every path of the person's unsaved files; both sides of the rename. */
const PERSONS = [
  "other.txt", "keep.txt", "both.txt", "notes.txt", "gone.txt", "old-name.txt", "new-name.txt",
  ...(posix ? ["script.sh", "link"] : []),
];

describe("a run over a person's unsaved files", () => {
  /** The repository's root; the project folder is this one unless a test nests it. */
  let repo: string;
  let projectDir: string;
  let henchDir: string;
  let rexDir: string;
  let cli: ScriptedClaudeCli;
  let cleanup: string[];

  const git = (...args: string[]) => execFileSync("git", args, { cwd: projectDir, encoding: "utf-8" });
  const put = (path: string, text: string) => writeFileSync(join(projectDir, path), text, "utf-8");
  const read = (path: string) => readFileSync(join(projectDir, path), "utf-8");

  /** What git and the disk hold for each of `paths`: index entry, bytes or target, mode. */
  function stateOf(paths: readonly string[]): Record<string, unknown> {
    return Object.fromEntries(paths.map((path) => {
      const abs = join(projectDir, path);
      const index = git("ls-files", "-s", "--", path);
      let file: unknown = "absent";
      if (existsSync(abs) || (posix && path === "link")) {
        const stat = lstatSync(abs);
        file = stat.isSymbolicLink()
          ? { link: readlinkSync(abs) }
          : { bytes: readFileSync(abs, "hex"), mode: stat.mode };
      }
      return [path, { index, file }];
    }));
  }

  /** Tracked files the person then changes, committed as the baseline. */
  function commitBaseline(at: string): void {
    for (const name of ["app", "other", "keep", "both", "gone", "old-name"]) put(`${name}.txt`, `${name} line one\nline two\n`);
    if (posix) {
      put("script.sh", "#!/bin/sh\n");
      symlinkSync("app.txt", join(projectDir, "link"));
    }
    commitGitFixtureBaseline(at);
  }

  function leaveUnsavedFiles(): void {
    put("other.txt", "the person's edit\n"); // ` M`
    put("keep.txt", "the person's staged edit\n"); // `M `
    git("add", "keep.txt");
    put("both.txt", "first half\n"); // `MM`
    git("add", "both.txt");
    put("both.txt", "first half\nsecond half\n");
    put("notes.txt", "the person's notes\n"); // `??`
    unlinkSync(join(projectDir, "gone.txt")); // ` D`
    renameSync(join(projectDir, "old-name.txt"), join(projectDir, "new-name.txt")); // `R `
    git("add", "-A", "--", "old-name.txt", "new-name.txt");
    if (posix) {
      chmodSync(join(projectDir, "script.sh"), 0o755);
      unlinkSync(join(projectDir, "link"));
      symlinkSync("notes.txt", join(projectDir, "link"));
    }
  }

  beforeEach(async () => {
    vi.resetModules();
    ({ projectDir, henchDir, rexDir } = await setupScriptedProject("hench-keep-unsaved-"));
    repo = projectDir;
    cleanup = [projectDir];
    await saveConfig(henchDir, { ...(await loadConfig(henchDir)), autoCommit: false });
    put(".gitignore", ".run-logs/\n.hench/runs/\n.hench/locks/\n.rex/execution-log*.jsonl\n.rex/.cache/\n");
    // The fixture tracks the log its baseline commit found; `ndx init` ignores it.
    git("rm", "-q", "--cached", ".rex/execution-log.jsonl");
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
    for (const dir of cleanup) await cleanupProjectDir(dir);
  });

  /** The agent's session: its own work, then `extra`, then the message for hench's commit. */
  const agent = (extra: () => void = () => {}, message: string | null = "feat: the app"): ScriptedTurn => () => {
    put("app.txt", "the run's change\n");
    put("new.txt", "the run's new file\n");
    git("add", "--", "app.txt");
    extra();
    if (message !== null) put(".hench-commit-msg.txt", `${message}\n`);
    return { lines: [initLine(SESSION), resultLine(SESSION, "Done.")] };
  };

  async function run(opts: { keepUnsaved?: boolean; [key: string]: unknown } = {}): Promise<RunRecord> {
    const { keepUnsaved, ...extra } = opts;
    const { createStore } = await import("@n-dx/rex/dist/store/index.js");
    const { cliLoop } = await import("../../src/agent/lifecycle/cli-loop.js");
    const unsavedBefore = keepUnsaved
      ? await (await import("../../src/process/unsaved-files.js")).recordUnsavedFiles(projectDir)
      : undefined;
    const result = await cliLoop({
      config: (await loadConfig(henchDir)) as never,
      store: createStore("file", rexDir),
      projectDir,
      henchDir,
      taskId: "task-1",
      autonomous: true,
      yes: true,
      ...(unsavedBefore ? { unsavedBefore } : {}),
      ...extra,
    });
    return result.run;
  }

  /** Every path in the commits since `from`, repository-relative, the plan's own left out. */
  function committedSince(from: string): string[] {
    const out = git("log", "--no-renames", "--name-only", "--format=", `${from}..HEAD`);
    return [...new Set(out.split("\n").filter(Boolean))].filter((p) => !p.includes(".rex/")).sort();
  }

  /** The files the record says the run changed, the plan's own left out. */
  const changedOnRecord = (record: RunRecord): string[] =>
    record.structuredSummary!.filesChanged.filter((p) => !p.startsWith(".rex/")).sort();

  const head = () => git("rev-parse", "HEAD").trim();

  // ── Today's behaviour, unchanged without the option ────────────────────

  it("without the option, still refuses a run that leaves an unsaved file", async () => {
    commitBaseline(repo);
    leaveUnsavedFiles();
    const from = head();
    cli.script(agent());

    const record = await run();

    expect(record.status).toBe("failed");
    expect(record.error).toMatch(/still uncommitted/);
    expect(record.error).toContain("other.txt");
    expect(committedSince(from)).toEqual([]);
    expect(record.uncommittedPaths).toEqual(expect.arrayContaining(["other.txt", "both.txt", "notes.txt"]));
    expect(record).not.toHaveProperty("unsavedBefore");
  });

  it("without the option, still commits what the person had staged", async () => {
    commitBaseline(repo);
    put("keep.txt", "the person's staged edit\n");
    git("add", "keep.txt");
    const from = head();
    cli.script(agent());

    const record = await run();

    expect([record.status, record.error]).toEqual(["completed", undefined]);
    expect(committedSince(from)).toEqual(["app.txt", "keep.txt", "new.txt"]);
    expect(changedOnRecord(record)).toEqual(["app.txt", "keep.txt", "new.txt"]);
  });

  // ── With the option ────────────────────────────────────────────────────

  it("completes, commits only its own work and leaves every unsaved file as it was", async () => {
    commitBaseline(repo);
    leaveUnsavedFiles();
    const before = stateOf(PERSONS);
    const from = head();
    cli.script(agent());

    const record = await run({ keepUnsaved: true });

    expect([record.status, record.error]).toEqual(["completed", undefined]);
    expect(committedSince(from)).toEqual(["app.txt", "new.txt"]);
    expect(git("log", "--name-only", "--format=", `${from}..HEAD`)).toContain(".rex/");
    expect(stateOf(PERSONS)).toEqual(before);
    expect(record.uncommittedPaths).toEqual([]);
    expect(changedOnRecord(record)).toEqual(["app.txt", "new.txt"]);

    // The agent was told whose they are.
    const prompt = [...cli.invocations[0]!.args, cli.invocations[0]!.stdin].join("\n");
    expect(prompt).toContain("## Files That Are Not Yours");
    for (const path of PERSONS) expect(prompt).toContain(`- ${path}`);
    expect(prompt).toMatch(/Do not copy or move what is in them into another file either[^\n]*stop and say which one you need/);

    // Paths and hashes on the record, read back whole, and never content.
    const { loadRun } = await import("../../src/store/runs.js");
    const saved = await loadRun(henchDir, record.id);
    expect(saved.unsavedBefore!.map((f) => f.path).sort()).toEqual([...PERSONS].sort());
    expect(JSON.stringify(saved)).not.toMatch(/the person's (edit|notes|staged)|second half/);
  });

  it("commits only its own work when the agent commits for itself", async () => {
    commitBaseline(repo);
    await saveConfig(henchDir, { ...(await loadConfig(henchDir)), autoCommit: true });
    git("commit", "-qam", "test: autoCommit");
    leaveUnsavedFiles();
    const before = stateOf(PERSONS);
    const from = head();
    cli.script(agent(() => {
      git("add", "--", "new.txt");
      git("commit", "-qm", "feat: the app", "--", "app.txt", "new.txt");
    }, null));

    const record = await run({ keepUnsaved: true });

    expect([record.status, record.error]).toEqual(["completed", undefined]);
    expect(committedSince(from)).toEqual(["app.txt", "new.txt"]);
    expect(stateOf(PERSONS)).toEqual(before);
  });

  it.each<[string, string, () => void]>([
    ["changes", "other.txt", () => put("other.txt", "the agent's edit\n")],
    ["deletes", "notes.txt", () => unlinkSync(join(projectDir, "notes.txt"))],
    ["stages", "other.txt", () => { git("add", "--", "other.txt"); }],
    ["puts back", "other.txt", () => { git("checkout", "-q", "--", "other.txt"); }],
    ["unstages", "keep.txt", () => { git("reset", "-q", "--", "keep.txt"); }],
  ])("refuses a run whose agent %s %s, naming it and committing none of it", async (_what, path, touch) => {
    commitBaseline(repo);
    leaveUnsavedFiles();
    const from = head();
    cli.script(agent(touch));

    const record = await run({ keepUnsaved: true });

    expect(record.status).toBe("failed");
    expect(record.error).toContain(path);
    expect(record.error).toMatch(/unsaved before the build and are not as they were/);
    expect(record.error).not.toMatch(/git (add|stash|commit)/);
    expect(committedSince(from)).toEqual([]);
    expect(record.uncommittedPaths).toContain(path);
    expect(record.uncommittedPaths).not.toContain("both.txt");
  });

  it("fails and names a person's file the agent committed, and leaves the commit", async () => {
    commitBaseline(repo);
    leaveUnsavedFiles();
    const from = head();
    cli.script(agent(() => { git("commit", "-qm", "feat: swept", "--", "app.txt", "keep.txt"); }));

    const record = await run({ keepUnsaved: true });

    expect(record.status).toBe("failed");
    expect(record.error).toMatch(/unsaved before the build and were committed while it was running/);
    expect(record.error).toContain("keep.txt");
    expect(committedSince(from)).toContain("keep.txt");
  });

  it("names a committed file even when a later commit took it out again", async () => {
    commitBaseline(repo);
    leaveUnsavedFiles();
    cli.script(agent(() => {
      git("commit", "-qm", "feat: swept", "--", "keep.txt");
      git("reset", "-q", "HEAD~1", "--", "keep.txt");
      git("commit", "-qm", "undo", "--allow-empty");
    }));

    const record = await run({ keepUnsaved: true });

    expect(record.status).toBe("failed");
    expect(record.error).toContain("keep.txt");
  });

  it("does not commit a review repair to an unsaved file", async () => {
    commitBaseline(repo);
    leaveUnsavedFiles();
    const from = head();
    const { recordUnsavedFiles } = await import("../../src/process/unsaved-files.js");
    const { commitReviewRepairsIfNeeded } = await import("../../src/agent/lifecycle/shared.js");
    const record = {
      id: "run-1", taskId: "task-1", unsavedBefore: await recordUnsavedFiles(projectDir),
      review: { repairedFiles: ["app.txt", "other.txt"] },
    } as unknown as RunRecord;
    put("app.txt", "repaired\n");
    put("other.txt", "repaired\n");
    const index = git("ls-files", "-s");

    await expect(commitReviewRepairsIfNeeded(projectDir, record)).rejects.toThrow(/other\.txt.*unsaved before the run/s);

    expect(head()).toBe(from);
    expect(git("ls-files", "-s")).toBe(index);
  });

  it("counts a file edited during the run and not recorded as it does today", async () => {
    commitBaseline(repo);
    put("notes.txt", "the person's notes\n");
    cli.script(agent(() => {
      git("add", "new.txt");
      git("commit", "-qm", "feat: the app");
      put("other.txt", "edited while the run worked\n");
    }, null));

    const record = await run({ keepUnsaved: true });

    expect(record.status).toBe("failed");
    expect(record.error).toMatch(/still uncommitted/);
    expect(record.error).toContain("other.txt");
    expect(record.error).not.toContain("notes.txt");
  });

  it("does not read the person's files as the work of a run that changed nothing", async () => {
    commitBaseline(repo);
    leaveUnsavedFiles();
    const nothing: ScriptedTurn = () => ({ lines: [initLine(SESSION), resultLine(SESSION, "Done.")] });
    cli.script(nothing, nothing);

    const record = await run({ keepUnsaved: true });

    expect(record.status).toBe("failed");
    expect(record.error).toMatch(/No changes detected/);
    expect(record.structuredSummary!.filesChanged).toEqual([]);
  });

  it("commits an unsaved plan file before the run, and leaves the legacy one n-dx never writes alone", async () => {
    commitBaseline(repo);
    writeFileSync(join(rexDir, "prd.md"), readFileSync(join(rexDir, "prd.md"), "utf-8") + "\n", "utf-8");
    writeFileSync(join(rexDir, "tree-meta.json"), '{ "title": "Test" }\n', "utf-8");
    const from = head();
    cli.script(agent());

    const { performPreRunCommitGateIfNeeded } = await import("../../src/agent/lifecycle/pre-run-commit-gate.js");
    await performPreRunCommitGateIfNeeded({ projectDir, henchDir, keepUnsaved: true, deps: { isTTY: false } });
    expect(git("show", "--name-only", "--format=", "HEAD").trim()).toBe(".rex/tree-meta.json");
    const record = await run({ keepUnsaved: true });

    expect([record.status, record.error]).toEqual(["completed", undefined]);
    const committed = git("log", "--name-only", "--format=", `${from}..HEAD`);
    expect(committed).not.toContain("prd.md");
    expect(committed).toContain(".rex/prd_tree/");
    expect(record.uncommittedPaths).toEqual([]);
  });

  it("does not add its log line to an unsaved .gitignore", async () => {
    commitBaseline(repo);
    put(".gitignore", ".hench/runs/\n.hench/locks/\n");
    const before = stateOf([".gitignore"]);
    cli.script(agent());

    const record = await run({ keepUnsaved: true });

    expect([record.status, record.error]).toEqual(["completed", undefined]);
    expect(stateOf([".gitignore"])).toEqual(before);
  });

  it("commits by path from the commit-message timer too", async () => {
    commitBaseline(repo);
    leaveUnsavedFiles();
    const before = stateOf(PERSONS);
    const from = head();
    const { recordUnsavedFiles } = await import("../../src/process/unsaved-files.js");
    const { startCommitMsgWatcher } = await import("../../src/agent/lifecycle/commit-msg-watcher.js");
    const unsavedBefore = await recordUnsavedFiles(projectDir);
    put("app.txt", "the run's change\n");
    git("add", "app.txt");
    put(".hench-commit-msg.txt", "feat: timed\n");

    const watcher = startCommitMsgWatcher({ projectDir, timeoutMs: 10, unsavedBefore });
    try {
      await vi.waitFor(() => expect(watcher.didAutoCommit()).toBe(true), { timeout: 15_000 });
    } finally {
      watcher.cancel();
    }

    expect(committedSince(from)).toEqual(["app.txt"]);
    expect(stateOf(PERSONS)).toEqual(before);
  });

  it("defers a quick review finding and starts no fix session", async () => {
    commitBaseline(repo);
    leaveUnsavedFiles();
    const before = stateOf(PERSONS);
    const findings = JSON.stringify({
      findings: [{ title: "app.txt is wrong", location: "app.txt", severity: "medium", verdict: "should-fix",
        scenario: "read it", expected: "right" }],
      summary: "read app.txt",
    });
    cli.script(agent(), () => ({
      lines: [{ type: "result", result: findings, usage: { input_tokens: 5, output_tokens: 5 } }],
    }));

    const record = await run({ keepUnsaved: true, quickReview: { reviews: 1 } });

    expect([record.status, record.error]).toEqual(["completed", undefined]);
    expect(cli.invocations).toHaveLength(2);
    expect(record.quickReview!.fix!.notStarted).toMatch(/held changes from before the run/);
    expect(record.quickReview!.findings.map((f) => f.outcome)).toEqual(["deferred"]);
    expect(stateOf(PERSONS)).toEqual(before);
  });

  // ── Where the project sits ─────────────────────────────────────────────

  it("works in a folder inside the repository", async () => {
    const outer = mkdtempSync(join(realpathSync(tmpdir()), "hench-keep-nested-"));
    ({ projectDir, henchDir, rexDir } = await setupScriptedProject(`${basename(outer)}/sub-`));
    cleanup.push(outer);
    await saveConfig(henchDir, { ...(await loadConfig(henchDir)), autoCommit: false });
    put(".gitignore", ".run-logs/\n.hench/runs/\n.hench/locks/\n.rex/execution-log*.jsonl\n.rex/.cache/\n");
    rmSync(join(projectDir, ".git"), { recursive: true, force: true, ...RM_RETRY });
    commitBaseline(outer);
    leaveUnsavedFiles();
    writeFileSync(join(outer, "above.txt"), "outside the project\n", "utf-8");
    const before = stateOf(PERSONS);
    const from = head();
    cli.script(agent());

    const record = await run({ keepUnsaved: true });

    const sub = basename(projectDir);
    expect([record.status, record.error]).toEqual(["completed", undefined]);
    expect(committedSince(from)).toEqual([`${sub}/app.txt`, `${sub}/new.txt`]);
    expect(stateOf(PERSONS)).toEqual(before);
    expect(readFileSync(join(outer, "above.txt"), "utf-8")).toBe("outside the project\n");
  });

  it("works in a linked worktree", async () => {
    commitBaseline(repo);
    const parent = mkdtempSync(join(realpathSync(tmpdir()), "hench-keep-linked-"));
    cleanup.unshift(parent);
    git("worktree", "add", "-q", "-b", "linked", join(parent, "tree"));
    projectDir = join(parent, "tree");
    henchDir = join(projectDir, ".hench");
    rexDir = join(projectDir, ".rex");
    leaveUnsavedFiles();
    const before = stateOf(PERSONS);
    const from = head();
    cli.script(agent());

    const record = await run({ keepUnsaved: true });

    expect([record.status, record.error]).toEqual(["completed", undefined]);
    expect(committedSince(from)).toEqual(["app.txt", "new.txt"]);
    expect(stateOf(PERSONS)).toEqual(before);
    expect(read("app.txt")).toBe("the run's change\n");
  });

  // ── The other places that ask whether the folder is clean ──────────────

  it("answers the same way wherever the folder is asked about", async () => {
    commitBaseline(repo);
    leaveUnsavedFiles();
    const { recordUnsavedFiles } = await import("../../src/process/unsaved-files.js");
    const { hasUnfinishedWork } = await import("../../src/agent/lifecycle/background-wait.js");
    const { readGateOnlyGitFacts } = await import("../../src/agent/lifecycle/gate-only-retry.js");
    const { performPreRunCommitGateIfNeeded } = await import("../../src/agent/lifecycle/pre-run-commit-gate.js");
    const { shouldStopForUncommittedWork } = await import("../../src/cli/commands/run.js");
    const unsavedBefore = await recordUnsavedFiles(projectDir);
    const answers = async () => ({
      unfinished: await hasUnfinishedWork({ projectDir, autoCommit: true, unsavedBefore }),
      clean: (await readGateOnlyGitFacts(projectDir, [], unsavedBefore)).clean,
      stops: await shouldStopForUncommittedWork(projectDir, true, false, unsavedBefore),
    });
    const priorExitCode = process.exitCode;
    try {
      expect(await answers()).toEqual({ unfinished: false, clean: true, stops: false });
      put("other.txt", "touched\n");
      expect(await answers()).toEqual({ unfinished: true, clean: false, stops: true });
    } finally {
      process.exitCode = priorExitCode;
    }

    // The pre-run step asks nothing, attended or not, and commits nothing.
    const from = head();
    const promptChoice = vi.fn();
    expect(await performPreRunCommitGateIfNeeded({
      projectDir, henchDir, keepUnsaved: true, requireCleanTree: true, deps: { isTTY: true, promptChoice },
    })).toBe("proceed");
    expect(promptChoice).not.toHaveBeenCalled();
    expect(head()).toBe(from);
  });

  it("lets fail-forward commit nothing between tasks", async () => {
    commitBaseline(repo);
    put(".n-dx.json", JSON.stringify({ features: { git: { failForward: true } } }));
    git("add", ".n-dx.json");
    git("commit", "-qm", "test: fail-forward");
    leaveUnsavedFiles();
    const { recordUnsavedFiles } = await import("../../src/process/unsaved-files.js");
    const { shouldStopForUncommittedWork } = await import("../../src/cli/commands/run.js");
    const unsavedBefore = await recordUnsavedFiles(projectDir);
    const from = head();
    put("left.txt", "left by the last task\n");
    const priorExitCode = process.exitCode;
    try {
      expect(await shouldStopForUncommittedWork(projectDir, true, false, unsavedBefore)).toBe(true);
    } finally {
      process.exitCode = priorExitCode;
    }
    expect(head()).toBe(from);
  });

  it("loads a run record written before the field existed", async () => {
    const { validateRunRecord } = await import("../../src/schema/validate.js");
    const old = {
      id: "r", taskId: "t", taskTitle: "T", startedAt: "2026-01-01T00:00:00.000Z", status: "completed",
      turns: 0, tokenUsage: { input: 0, output: 0 }, toolCalls: [], model: "m",
    };
    const result = validateRunRecord(old) as { ok: boolean; data: RunRecord };
    expect(result.ok).toBe(true);
    expect(result.data).not.toHaveProperty("unsavedBefore");
  });
});

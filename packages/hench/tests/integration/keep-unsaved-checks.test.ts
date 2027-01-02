// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitMayFail, setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";
import type { RunRecord } from "../../src/schema/index.js";

/**
 * What a `--keep-unsaved` run checks before it starts and when it ends: git in
 * the middle of an operation, a retry of the test gate alone, odd file names,
 * large folders, files that cannot be read, and the words of a refusal.
 */

const posix = process.platform !== "win32";
const canRead = process.getuid?.() === 0;

let p: KeepUnsavedProject;

beforeEach(async () => { p = await setupKeepUnsavedProject("hench-keep-checks-"); });
afterEach(async () => {
  vi.unstubAllEnvs();
  await p.dispose();
});

describe("git in the middle of an operation", () => {
  /** A branch whose one commit conflicts with this one's in `app.txt`. */
  function conflict(): void {
    const on = p.git("rev-parse", "--abbrev-ref", "HEAD").trim();
    p.git("checkout", "-qb", "theirs");
    p.put("app.txt", "theirs\n");
    p.git("commit", "-qam", "theirs");
    p.git("format-patch", "-q", "-1", "-o", join(p.gitDir(), "patches"));
    p.git("checkout", "-q", on);
    p.put("app.txt", "ours\n");
    p.git("commit", "-qam", "ours");
    p.put("app.txt", "later\n");
    p.git("commit", "-qam", "later");
  }

  const files = (dir: string): string[] => readdirSync(dir, { recursive: true, encoding: "utf-8" })
    .filter((f) => statSync(join(dir, f)).isFile()).sort()
    .map((f) => `${f} ${readFileSync(join(dir, f), "base64")}`);

  const OPERATIONS: Array<[string, () => void]> = [
    ["merge", () => gitMayFail(p.projectDir, "merge", "theirs")],
    ["rebase", () => gitMayFail(p.projectDir, "rebase", "theirs")],
    ["revert", () => gitMayFail(p.projectDir, "revert", "HEAD~1")],
    ["cherry-pick", () => gitMayFail(p.projectDir, "cherry-pick", "theirs")],
    ["patch", () => gitMayFail(p.projectDir, "am", join(p.gitDir(), "patches", "0001-theirs.patch"))],
  ];

  async function refused(name: string): Promise<void> {
    const message = `Git is in the middle of a ${name} in this folder. Finish it or cancel it, then start the build again.`;
    const { cmdRun } = await import("../../src/cli/commands/run.js");
    const { resolveRun } = await import("../../src/cli/commands/run-resolve.js");
    const before = files(p.gitDir());
    const flags = { task: "task-1", auto: "true", "keep-unsaved": "true" };

    await expect(cmdRun(p.projectDir, flags)).rejects.toThrow(message);
    const { refusals } = await resolveRun(p.projectDir, flags);

    expect(refusals.find((r) => r.code === "git-in-progress")?.message).toBe(message);
    expect(p.cli.invocations).toHaveLength(0);
    expect(files(p.gitDir())).toEqual(before);
    const without = await resolveRun(p.projectDir, { task: "task-1", auto: "true" });
    expect(without.refusals.map((r) => r.code)).not.toContain("git-in-progress");
  }

  it.each(OPERATIONS)("refuses during a %s", async (name, begin) => {
    conflict();
    begin();
    await refused(name);
  });

  it("asks about its own worktree only", async () => {
    conflict();
    const main = p.projectDir;
    const parent = mkdtempSync(join(realpathSync(tmpdir()), "hench-keep-linked-"));
    p.cleanup.unshift(parent);
    p.git("worktree", "add", "-q", "-b", "linked", join(parent, "tree"));
    gitMayFail(main, "merge", "theirs");
    const { gitOperationRefusal } = await import("../../src/process/git-operation.js");
    expect(await gitOperationRefusal(main)).toMatch(/a merge/);

    p.projectDir = join(parent, "tree");
    p.henchDir = join(p.projectDir, ".hench");
    p.rexDir = join(p.projectDir, ".rex");
    expect(await gitOperationRefusal(p.projectDir)).toBeUndefined();
    gitMayFail(p.projectDir, "cherry-pick", "theirs");
    await refused("cherry-pick");
  });
});

describe("a retry of the test gate alone", () => {
  /** A run that committed `app.txt` and `new.txt` and failed only at the gate. */
  async function failedAtGate(): Promise<{ failed: RunRecord; from: string }> {
    const from = p.head();
    p.put("app.txt", "the first attempt\n");
    p.put("new.txt", "new\n");
    p.git("add", "app.txt", "new.txt");
    p.git("commit", "-qm", "feat: first attempt");
    const failed = {
      id: "run-first", taskId: "task-1", taskTitle: "Scripted task", startedAt: "2026-01-01T00:00:00.000Z",
      status: "failed", turns: 1, tokenUsage: { input: 0, output: 0 }, toolCalls: [], model: "m", startHead: from,
      commits: [{ sha: p.head(), subject: "feat: first attempt" }],
      testGate: { ran: true, passed: false, packages: [] },
      completionHold: { outcome: "not-applied", requestedAt: "2026-01-01T00:01:00.000Z" },
    } as unknown as RunRecord;
    return { failed, from };
  }

  it.each([
    ["is one the earlier commits changed", "app.txt", false],
    ["is another one", "other.txt", true],
  ])("is used only for committed work: the unsaved file %s", async (_what, path, eligible) => {
    const { failed } = await failedAtGate();
    p.put(path, "the person's version, which passes\n");
    const { recordUnsavedFiles } = await import("../../src/process/unsaved-files.js");
    const retry = await import("../../src/agent/lifecycle/gate-only-retry.js");
    const recorded = await recordUnsavedFiles(p.projectDir);

    const facts = await retry.readGateOnlyGitFacts(p.projectDir, retry.gateOnlyProbeCommits([failed]), recorded);
    const decision = retry.decideGateOnlyRetry([failed], facts);

    expect(decision.eligible).toBe(eligible);
    if (!eligible) expect(decision).toMatchObject({ reason: expect.stringContaining("app.txt") });
  });

  it("counts a recorded file that commits since the start changed, so the gate has something to test", async () => {
    const { from } = await failedAtGate();
    p.put("app.txt", "the person's version\n");
    p.put("other.txt", "the person's edit\n");
    const { recordUnsavedFiles } = await import("../../src/process/unsaved-files.js");
    const { discoverChangedFiles } = await import("../../src/validation/changed-files.js");
    const unsavedBefore = await recordUnsavedFiles(p.projectDir);

    const changed = await discoverChangedFiles({ projectDir: p.projectDir, startingHead: from, baselineUntracked: [], unsavedBefore });

    expect(changed!.sort()).toEqual(["app.txt", "new.txt"]);
  });
});

describe("the words of a refusal", () => {
  it("say the file changed while the build ran, and name the build's own work, staged or not", async () => {
    p.leaveUnsavedFiles();
    p.cli.script(p.agent(() => p.put("other.txt", "changed\n")));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toContain(
      "These files were unsaved before the build and are not as they were. They changed while it was running:\n  other.txt",
    );
    expect(run.error).toMatch(/still in the folder[^]*app\.txt[^]*new\.txt/);
    expect(run.error).not.toMatch(/This run|git (add|stash|commit)/);
    expect(run.unsavedTouched).toEqual(["other.txt"]);
  });

  it("are the same between two tasks", async () => {
    p.leaveUnsavedFiles();
    const unsavedBefore = await p.start();
    p.put("other.txt", "changed\n");
    const { shouldStopForUncommittedWork } = await import("../../src/cli/commands/run.js");
    const priorExitCode = process.exitCode;
    try {
      expect(await shouldStopForUncommittedWork(p.projectDir, true, false, unsavedBefore)).toBe(true);
    } finally {
      process.exitCode = priorExitCode;
    }
    expect(p.output()).toMatch(/They changed while it was running:\n {2}other\.txt/);
  });
});

describe("file names", () => {
  it.each([
    ["a non-ASCII letter", "naïve.txt"],
    ...(posix ? [["a quote", 'we"ird.txt'], ["a line break", "two\nlines.txt"]] : []),
  ])("with %s are not read as the work of a run that changed nothing", async (_what, name) => {
    p.put(name!, "committed\n");
    p.git("add", "-A");
    p.git("commit", "-qm", "odd name");
    p.put(name!, "the person's edit\n");
    p.put(`new-${name!}`, "the person's new file\n");
    p.cli.script(p.idle, p.idle);

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/No changes detected/);
    expect(run.structuredSummary!.filesChanged).toEqual([]);
  });

  it("are read whole from a commit and from the change since the start, a rename as its new name", async () => {
    const { captureCommitChanges } = await import("../../src/agent/analysis/git-changed-files.js");
    const { discoverChangedFiles } = await import("../../src/validation/changed-files.js");
    p.put("old name.txt", "one\ntwo\nthree\nfour\n");
    p.git("add", "-A");
    p.git("commit", "-qm", "odd name");
    const from = p.head();
    p.git("mv", "old name.txt", "naïve.txt");
    const staged = await discoverChangedFiles({ projectDir: p.projectDir, startingHead: from });
    expect(staged).toEqual(["naïve.txt"]);
    p.put("later.txt", "new\n");
    p.git("add", "-A");
    p.git("commit", "-qm", "rename");

    expect(await captureCommitChanges(p.head(), p.projectDir)).toEqual([
      { status: "A", path: "later.txt" },
      { status: "R", path: "naïve.txt" },
    ]);
  });
});

describe("a folder that is large or cannot be read", () => {
  it("starts over 12,000 unsaved files under long paths", async () => {
    const dir = join("a".repeat(60), "b".repeat(60));
    mkdirSync(join(p.projectDir, dir), { recursive: true });
    for (let i = 0; i < 12_000; i++) writeFileSync(join(p.projectDir, dir, `file-${i}.txt`), "");
    p.put(".rex/pending-proposals.json", "[]\n");

    const recorded = await p.start();

    expect(recorded.filter((f) => f.path.includes("file-"))).toHaveLength(12_000);
    expect(p.git("show", "--name-only", "--format=", "HEAD").trim()).toBe(".rex/pending-proposals.json");
    const { findUncommittedWork } = await import("../../src/agent/lifecycle/uncommitted-work-gate.js");
    expect((await findUncommittedWork({ projectDir: p.projectDir, unsavedBefore: recorded })).clean).toBe(true);
  }, 180_000);

  it("ends the run as failed with one sentence when the folder cannot be read at the end", async () => {
    p.leaveUnsavedFiles();
    p.cli.script(p.agent(() => writeFileSync(join(p.gitDir(), "index"), "not an index")));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toBe("The files that were unsaved before the build could not be checked, because git could not read this folder.");
    const { loadRun } = await import("../../src/store/runs.js");
    expect(await loadRun(p.henchDir, run.id)).toMatchObject({ status: "failed", error: run.error });
  });

  it.skipIf(!posix || canRead).each([
    ["a file", "secret.txt"],
    ["a folder", "locked"],
    ["what is in a folder of its own", "sub/secret.txt"],
  ])("does not start when %s cannot be read, and says so in --resolve", async (what, path) => {
    if (what === "a folder") p.put("locked/inside.txt", "inside\n");
    else p.put(path, "cannot be read\n");
    if (path.startsWith("sub/")) p.git("init", "-q", "sub");
    p.put(".rex/pending-proposals.json", "[]\n");
    const locked = join(p.projectDir, path);
    chmodSync(locked, 0o000);
    const from = p.head();
    try {
      const { resolveRun } = await import("../../src/cli/commands/run-resolve.js");
      const { refusals } = await resolveRun(p.projectDir, { task: "task-1", auto: "true", "keep-unsaved": "true" });
      const { error, runs } = await p.cmd();

      expect(error!.message).toContain(path.split("/")[0]);
      expect(error!.message).toContain("Nothing was changed.");
      expect(refusals.find((r) => r.code === "unsaved-unreadable")?.message).toBe(error!.message);
      expect([runs, p.cli.invocations, p.copies(), p.head()]).toEqual([[], [], [], from]);
    } finally {
      chmodSync(locked, 0o755);
    }
  });
});

vi.setConfig({ testTimeout: 60_000 });

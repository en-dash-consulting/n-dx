// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";
import type { RunRecord } from "../../src/schema/index.js";

/**
 * The commits n-dx makes in a `--keep-unsaved` run: plan files first, and no
 * file that was unsaved before in any of them, whatever a hook does. Whole
 * runs in a real repository with a stand-in agent.
 */

const PERSONS = ["other.txt", "keep.txt", "notes.txt"];
const V2_TREE = join(import.meta.dirname, "../../../rex/tests/fixtures/v2-tree");
const PLANNING = "chore(prd): commit planning changes before run";
const WIRE_ID ="c0000000-0000-4000-8000-000000000002";

let p: KeepUnsavedProject;

beforeEach(async () => { p = await setupKeepUnsavedProject(); });
afterEach(async () => { await p.dispose(); });

const outcome = (run: RunRecord) => [run.status, run.error];

describe("the plan files", () => {
  it("are committed before the run, so one the agent deletes can be read from git", async () => {
    rmSync(p.rexDir, { recursive: true });
    cpSync(V2_TREE, p.rexDir, { recursive: true });
    p.put(".rex/config.json", JSON.stringify({ schema: "rex/v1", project: "shop", adapter: "file" }));
    p.put(".rex/changes/add-apple-pay/state.yaml", 'schema: "rex/v2"\nitems:\n  "c0000000-0000-4000-8000-000000000001":\n    status: "pending"\n');
    const change = join(p.rexDir, "changes/add-apple-pay");
    const aside = join(p.projectDir, ".hench/runs/aside");
    cpSync(change, aside, { recursive: true });
    rmSync(change, { recursive: true });
    p.git("add", "-A");
    p.git("commit", "-qm", "a plan without the change");
    cpSync(aside, change, { recursive: true });
    p.taskId = WIRE_ID;
    p.leaveUnsavedFiles();
    const before = p.stateOf(PERSONS);
    const from = p.head();
    const state = ".rex/changes/add-apple-pay/index.md";
    p.cli.script(p.agent(() => {
      p.remove(state);
      p.put(state, p.git("show", `HEAD:${state}`));
    }));

    const run = await p.run({ keepUnsaved: true });

    expect(outcome(run)).toEqual(["completed", undefined]);
    expect(p.git("log", "--reverse", "--format=%s", `${from}..HEAD`).trim().split("\n")[0]).toBe(PLANNING);
    const work = p.git("show", "--name-only", "--format=", "HEAD");
    expect(work).toContain(".rex/product/");
    expect(work).toContain(".rex/changes/add-apple-pay/state.yaml");
    expect(p.git("status", "--porcelain", "--", ".rex")).toBe("");
    expect(p.committedSince(from)).toEqual(["app.txt", "new.txt"]);
    expect(p.stateOf(PERSONS)).toEqual(before);
  });

  it("fail the run when an unsaved one is not as it was and no commit took it", async () => {
    p.put(".rex/workflow.md", "the person's words\n");
    p.cli.script(p.agent(() => p.put(".rex/workflow.md", "the agent's\n")));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.unsavedTouched).toEqual([".rex/workflow.md"]);
  });

  it("leave a tracked execution log out of the last check", async () => {
    p.git("rm", "-q", "-r", "--cached", ".hench");
    p.put(".gitignore", ".run-logs/\n.hench/\n.rex/.cache/\n");
    p.git("add", "-f", ".rex/execution-log.jsonl", ".gitignore");
    p.git("commit", "-qm", "track the log");
    p.leaveUnsavedFiles();
    p.put(".rex/.cache/prd.json", "{}\n");
    p.cli.script(p.agent());

    expect(outcome(await p.run({ keepUnsaved: true }))).toEqual(["completed", undefined]);
  });
});

describe("a pre-commit hook that runs git add -u", () => {
  beforeEach(() => { p.hook("pre-commit", "git add -u"); });

  it("gets no unsaved file into the planning commit or the work commit", async () => {
    p.leaveUnsavedFiles();
    p.put(".rex/pending-proposals.json", "[]\n");
    const before = p.stateOf(PERSONS);
    const from = p.head();
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(outcome(run)).toEqual(["completed", undefined]);
    expect(p.committedSince(from)).toEqual(["app.txt", "new.txt"]);
    expect(p.git("log", "--format=%s", `${from}..HEAD`).trim().split("\n")).toEqual(["feat: the app", PLANNING]);
    expect(p.stateOf(PERSONS)).toEqual(before);
    expect(p.staged()).toEqual(["keep.txt"]);
    expect(run).not.toHaveProperty("unsavedTouched");
    expect(p.output().match(/took 2 file\(s\) that were unsaved before the build out of/g)).toHaveLength(2);
  });

  it("gets none into the plan completion joined to the agent's own commit", async () => {
    await p.setAutoCommit(true);
    p.git("commit", "-qam", "test: autoCommit", "--no-verify");
    p.leaveUnsavedFiles();
    const before = p.stateOf(PERSONS);
    const from = p.head();
    p.cli.script(p.agent(() => {
      p.git("add", "--", "new.txt");
      p.git("commit", "-q", "--no-verify", "-m", "feat: the app", "-m", "N-DX-Item: task-1", "--", "app.txt", "new.txt");
    }, null));

    const run = await p.run({ keepUnsaved: true });

    expect(outcome(run)).toEqual(["completed", undefined]);
    expect(p.git("rev-list", "--count", `${from}..HEAD`).trim()).toBe("1");
    expect(p.git("show", "--name-only", "--format=", "HEAD")).toContain(".rex/");
    expect(p.committedSince(from)).toEqual(["app.txt", "new.txt"]);
    expect(run.commits!.map((c) => c.sha)).toEqual([p.head()]);
    expect(p.stateOf(PERSONS)).toEqual(before);
  });

  it("gets none into the commit of the review's repairs", async () => {
    p.leaveUnsavedFiles();
    const before = p.stateOf(PERSONS);
    const from = p.head();
    const { recordUnsavedFiles } = await import("../../src/process/unsaved-files.js");
    const { commitReviewRepairsIfNeeded } = await import("../../src/agent/lifecycle/shared.js");
    const review = { repairedFiles: ["app.txt"] } as { repairedFiles: string[]; repairCommit?: string };
    const record = { id: "run-1", taskId: "task-1", unsavedBefore: await recordUnsavedFiles(p.projectDir), review };
    p.put("app.txt", "repaired\n");

    await commitReviewRepairsIfNeeded(p.projectDir, record as unknown as RunRecord);

    expect(p.committedSince(from)).toEqual(["app.txt"]);
    expect(review.repairCommit).toBe(p.head());
    expect(p.stateOf(PERSONS)).toEqual(before);
  });

  it("gets none into the commit of the --reset-deferred write", async () => {
    const { resolveStore } = await import("@n-dx/rex");
    const { resetDeferredAndCommit } = await import("../../src/cli/commands/run.js");
    const { recordUnsavedFiles } = await import("../../src/process/unsaved-files.js");
    const store = await resolveStore(p.rexDir);
    await store.updateItem("task-1", { status: "deferred" });
    p.git("add", "-A");
    p.git("commit", "-qm", "deferred");
    p.leaveUnsavedFiles();
    const before = p.stateOf(PERSONS);
    const from = p.head();

    await resetDeferredAndCommit(await resolveStore(p.rexDir), p.projectDir, { unsavedBefore: await recordUnsavedFiles(p.projectDir) });

    expect(p.head()).not.toBe(from);
    expect(p.committedSince(from)).toEqual([]);
    expect(p.stateOf(PERSONS)).toEqual(before);
  });

  it("does not make n-dx rewrite a commit the agent made", async () => {
    p.leaveUnsavedFiles();
    let swept = "";
    p.cli.script(p.agent(() => {
      p.git("commit", "-qm", "feat: swept");
      swept = p.head();
    }, null));

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(p.head()).toBe(swept);
    expect(run.error).toContain("These files were unsaved before the build and were committed while it was running:");
    expect(run.unsavedTouched).toEqual(expect.arrayContaining(["keep.txt", "other.txt"]));
  });
});

describe("a pre-commit hook that formats", () => {
  it("and stages leaves the index as the commit holds the run's files", async () => {
    p.hook("pre-commit", "echo formatted >> app.txt", "git add app.txt", "echo made > made.txt", "git add made.txt");
    p.leaveUnsavedFiles();
    const before = p.stateOf(PERSONS);
    const from = p.head();
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(outcome(run)).toEqual(["completed", undefined]);
    expect(p.git("show", "HEAD:app.txt")).toBe("the run's change\nformatted\n");
    expect(p.staged()).toEqual(["keep.txt"]);
    expect(p.committedSince(from)).toEqual(["app.txt", "made.txt", "new.txt"]);
    expect(p.git("status", "--porcelain", "--", "app.txt", "made.txt")).toBe("");
    expect(p.stateOf(PERSONS)).toEqual(before);
    expect(run.uncommittedPaths).toEqual([]);
  });

  it("a person's file ends the run as failed, also when the commit went through", async () => {
    p.hook("pre-commit", "echo formatted >> other.txt");
    p.leaveUnsavedFiles();
    const from = p.head();
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/are not as they were\. They changed while it was running:\n {2}other\.txt/);
    expect(run.error).toContain("n-dx kept a copy of them as they were before the build, on this computer.");
    expect(run.unsavedTouched).toEqual(["other.txt"]);
    expect(p.copies()).toEqual([run.id]);
    expect(p.committedSince(from)).toEqual(["app.txt", "new.txt"]);
    expect(p.output()).toMatch(/are not as they were\. They changed while it was running:\n\s+other\.txt/);
    const { loadRun } = await import("../../src/store/runs.js");
    expect((await loadRun(p.henchDir, run.id)).unsavedTouched).toEqual(["other.txt"]);
  });

  it("a person's file during the planning commit keeps the run from starting", async () => {
    p.hook("pre-commit", "echo formatted >> other.txt");
    p.leaveUnsavedFiles();
    p.put(".rex/pending-proposals.json", "[]\n");

    const { error, runs } = await p.cmd();

    expect(error!.message).toMatch(/did not start[^]*other\.txt[^]*n-dx kept a copy of them/);
    expect(error!.message).not.toMatch(/notes\.txt/);
    expect(p.cli.invocations).toHaveLength(0);
    expect(runs).toEqual([]);
    expect(p.copies()).toHaveLength(1);
  });
});

describe("the commit from a copy of the index", () => {
  /** Stage a change of the run's own and write its message. */
  async function ready() {
    p.leaveUnsavedFiles();
    const { recordUnsavedFiles } = await import("../../src/process/unsaved-files.js");
    const { commitStagedWork } = await import("../../src/process/unsaved-commits.js");
    const recorded = await recordUnsavedFiles(p.projectDir);
    p.put("app.txt", "the run's change\n");
    p.git("add", "app.txt");
    p.put(".hench-commit-msg.txt", "feat: the app\n");
    return () => commitStagedWork(p.projectDir, ".hench-commit-msg.txt", recorded);
  }

  it("says when the index is locked, and goes on", async () => {
    p.hook("pre-commit", "echo formatted >> app.txt", "git add app.txt", 'touch "$(git rev-parse --git-dir)/index.lock"');
    const commit = await ready();
    const from = p.head();

    await commit();

    expect(p.head()).not.toBe(from);
    expect(p.output()).toMatch(/git's index could not be brought up to date with the commit/i);
  });

  it("removes what a stopped commit left, and not what a running one uses", async () => {
    const commit = await ready();
    const gone = spawnSync(process.execPath, ["-e", ""]).pid;
    const left = join(p.gitDir(), `hench-commit-${gone}-abcdef`);
    const live = join(p.gitDir(), `hench-commit-${process.pid}-abcdef`);
    for (const dir of [left, live]) {
      mkdirSync(dir);
      writeFileSync(join(dir, "index"), "");
    }

    await commit();

    expect(existsSync(left)).toBe(false);
    expect(readdirSync(p.gitDir()).filter((n) => n.startsWith("hench-commit-"))).toEqual([`hench-commit-${process.pid}-abcdef`]);
  });

  it("refuses while git is in the middle of something", async () => {
    const commit = await ready();
    const from = p.head();
    mkdirSync(join(p.gitDir(), "rebase-merge"));

    await expect(commit()).rejects.toThrow(/in the middle of a rebase/);
    expect(p.head()).toBe(from);
  });
});

describe("without the option", () => {
  it("a hook's work goes into the one commit, the index follows and the hook runs once", async () => {
    p.hook("pre-commit", 'echo run >> "$(git rev-parse --git-dir)/hook.log"', "echo formatted >> app.txt", "git add -u");
    p.put("keep.txt", "the person's staged edit\n");
    p.git("add", "keep.txt");
    const from = p.head();
    p.cli.script(p.agent());

    const run = await p.run();

    expect(outcome(run)).toEqual(["completed", undefined]);
    expect(p.git("log", "--format=%s", `${from}..HEAD`).trim()).toBe("feat: the app");
    expect(p.committedSince(from)).toEqual(["app.txt", "keep.txt", "new.txt"]);
    expect(p.staged()).toEqual([]);
    expect(p.read(".git/hook.log")).toBe("run\n");
    expect(p.output()).not.toMatch(/unsaved/);
    expect(run).not.toHaveProperty("unsavedTouched");
  });

  it("the pre-run step does not commit plan files beside other work", async () => {
    p.leaveUnsavedFiles();
    p.put(".rex/pending-proposals.json", "[]\n");
    const from = p.head();
    const { performPreRunCommitGateIfNeeded } = await import("../../src/agent/lifecycle/pre-run-commit-gate.js");

    const answers = [];
    for (const allowDirty of [false, true]) {
      answers.push(await performPreRunCommitGateIfNeeded({
        projectDir: p.projectDir, henchDir: p.henchDir, autonomous: true, allowDirty, deps: { isTTY: false },
      }));
    }

    expect(answers).toEqual(["stop", "proceed"]);
    expect(p.head()).toBe(from);
  });
});

vi.setConfig({ testTimeout: 60_000 });

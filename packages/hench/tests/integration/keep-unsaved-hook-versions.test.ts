// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { RunRecord } from "../../src/schema/index.js";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";

/**
 * What a `--keep-unsaved` run does with a version of a file a commit hook
 * staged, and what it says of it. Whole runs in a real repository.
 */

/** A hook's line that ends it for every commit but the one of the build's work. */
const IN_WORK_COMMIT = "git diff --cached --quiet -- app.txt && exit 0";

let p: KeepUnsavedProject;

beforeEach(async () => { p = await setupKeepUnsavedProject("hench-keep-versions-"); });
afterEach(async () => { await p.dispose(); });

const idOf = (path: string): string => p.git("hash-object", "--", path).trim();
const idOfText = (text: string): string => {
  p.put(".git/text", text);
  return idOf(".git/text");
};
const addTask = async (id: string): Promise<void> => {
  const { resolveStore } = await import("@n-dx/rex");
  await (await resolveStore(p.rexDir)).addItem({ id, title: id, status: "pending", level: "task" } as never);
};

describe("a file the build did not touch that a commit hook changed", () => {
  it.each<[string, string[]]>([
    ["a version number", ["echo 2 > version.txt", "git add version.txt"]],
    ["a version number it writes again after staging it", ["echo 2 > version.txt", "git add version.txt", "echo 3 > version.txt"]],
    ["a file it deleted", ["git rm -q version.txt"]],
    ["a file it added and wrote again", ["echo 1 > dist.js", "git add dist.js", "echo 2 > dist.js"]],
  ])("is not left staged as it was before the commit: %s", async (_what, lines) => {
    p.put("version.txt", "1\n");
    p.git("add", "version.txt");
    p.git("commit", "-qm", "a version");
    p.leaveUnsavedFiles();
    p.hook("pre-commit", IN_WORK_COMMIT, ...lines);
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    // What the hook wrote after staging is not committed, and that is for the run's own check to say.
    expect(run.error ?? "").not.toContain("staged");
    expect(p.output()).not.toContain("left them staged");
    expect(p.staged()).toEqual(["keep.txt"]);
  });

  it("does not stop a loop", async () => {
    await addTask("task-2");
    p.put("version.txt", "1\n");
    p.git("add", "-A");
    p.git("commit", "-qm", "a second task and a version");
    p.leaveUnsavedFiles();
    p.hook("pre-commit", IN_WORK_COMMIT, "echo again >> version.txt", "git add version.txt");
    p.cli.script(p.agent());
    p.cli.script(p.agent(() => { p.put("app.txt", "more\n"); p.git("add", "app.txt"); }));

    const { runs } = await p.cmd({ iterations: "2" });

    expect(runs.map((run) => [run.status, run.error])).toEqual([["completed", undefined], ["completed", undefined]]);
    expect(p.git("show", "HEAD:version.txt")).toBe(p.read("version.txt"));
    expect(p.staged()).toEqual(["keep.txt"]);
  });
});

describe("a commit that was refused", () => {
  /** What git needs to write the index is taken, the first time only. */
  const LOCKS_ONCE = ["[ -e .git/once ] && exit 0", "touch .git/once", "git add -f notes.txt", 'touch "$GIT_INDEX_FILE.lock"'];

  it("does not fail the build when a later one of its work went through", async () => {
    p.leaveUnsavedFiles();
    const unsavedBefore = await p.start();
    const { KeepUnsavedChecks } = await import("../../src/agent/lifecycle/keep-unsaved-checks.js");
    const { commitStagedWork } = await import("../../src/process/unsaved-commits.js");
    const run = { id: "run-1", status: "completed", unsavedBefore, startHead: p.head() };
    p.hook("pre-commit", ...LOCKS_ONCE);
    p.put("app.txt", "the run's change\n");
    p.git("add", "app.txt");
    p.put(".hench-commit-msg.txt", "feat: the app\n");

    // The commit timer's, then the one at the end of the run.
    await expect(commitStagedWork(p.projectDir, ".hench-commit-msg.txt", unsavedBefore)).rejects.toThrow("could not check");
    await commitStagedWork(p.projectDir, ".hench-commit-msg.txt", unsavedBefore);
    await new KeepUnsavedChecks({ run: run as never, projectDir: p.projectDir, withdraw: async () => {} }).afterCommit();

    expect(p.git("show", "HEAD:app.txt")).toBe("the run's change\n");
    expect([run.status, (run as { error?: string }).error]).toEqual(["completed", undefined]);
    await p.end();
  });
});

/** A hook's lines that stage a version of its own of `path` and leave the file as it was. */
const stagesItsOwn = (path: string): string[] =>
  [`cp ${path} .git/mine`, `echo hook > ${path}`, `git add ${path}`, `cp .git/mine ${path}`];

describe("the run record after a later commit went through", () => {
  /**
   * The commit timer's commit, for which a hook stages its version of `path`, then the one at the end of the run.
   * Gives back what that run and the next one of a loop record.
   */
  async function recordsOf(path: string): Promise<[RunRecord, RunRecord]> {
    p.leaveUnsavedFiles();
    const unsavedBefore = await p.start();
    const { KeepUnsavedChecks } = await import("../../src/agent/lifecycle/keep-unsaved-checks.js");
    const { commitStagedWork } = await import("../../src/process/unsaved-commits.js");
    const { saveRun, loadRun } = await import("../../src/store/runs.js");
    p.hook("pre-commit", "[ -e .git/once ] && exit 0", "touch .git/once", ...stagesItsOwn(path));
    p.put("app.txt", "the run's change\n");
    p.git("add", "app.txt");
    p.put(".hench-commit-msg.txt", "feat: the app\n");
    const finish = async (id: string): Promise<RunRecord> => {
      const run = {
        id, taskId: "task-1", taskTitle: "a task", startedAt: new Date().toISOString(), status: "completed", turns: 1,
        tokenUsage: { input: 1, output: 1 }, turnTokenUsage: [], toolCalls: [], model: "a-model", unsavedBefore, startHead: p.head(),
      } as RunRecord;
      const checks = new KeepUnsavedChecks({ run, projectDir: p.projectDir, withdraw: async () => {} });
      await checks.afterCommit();
      await checks.atTheEnd();
      await saveRun(p.henchDir, run);
      return loadRun(p.henchDir, id);
    };

    await expect(commitStagedWork(p.projectDir, ".hench-commit-msg.txt", unsavedBefore)).rejects.toThrow("no file holds this version");
    await commitStagedWork(p.projectDir, ".hench-commit-msg.txt", unsavedBefore);
    const records: [RunRecord, RunRecord] = [await finish("run-1"), await finish("run-2")];
    await p.end();
    return records;
  }

  it("names a hook's version that is staged nowhere", async () => {
    const [run, next] = await recordsOf("keep.txt");

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(p.git("show", "HEAD:app.txt")).toBe("the run's change\n");
    expect(run.hookVersions).toEqual([{ path: "keep.txt", object: idOfText("hook\n") }]);
    expect(next).not.toHaveProperty("hookVersions");
  });

  it("does not name one that stayed staged", async () => {
    const [run] = await recordsOf("notes.txt");

    expect(p.git("show", ":notes.txt")).toBe("hook\n");
    expect(run).not.toHaveProperty("hookVersions");
  });
});

describe("a hook's copy of an ignored file that it deleted again", () => {
  const FOR_ALL = "a line for everybody";
  const WHOLE = `${FOR_ALL}\na line of their own\n`;

  /** An ignored file of which git leaves a line out when it commits it. */
  function ignoreFiltered(text: string): void {
    p.put(".gitattributes", "*.conf filter=half\n");
    p.put(".gitignore", `${p.read(".gitignore")}mine.conf\n`);
    p.git("add", ".gitattributes", ".gitignore");
    p.git("commit", "-qm", "a filter");
    p.git("config", "filter.half.clean", "sed -e '/of their own/d'");
    p.put("mine.conf", text);
  }

  it("is not taken out when the file only holds what the filter leaves", async () => {
    ignoreFiltered(WHOLE);
    const from = p.head();
    p.hook("pre-commit", IN_WORK_COMMIT, "cp mine.conf copy.txt", "git add copy.txt", "rm copy.txt", `echo ${FOR_ALL} > mine.conf`);
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, p.head()]).toEqual(["failed", from]);
    expect(run.error).toContain("no file holds this version any more:\n  copy.txt (it holds the same as mine.conf)\n");
    expect(p.git("show", ":copy.txt")).toBe(WHOLE);
  });

  it.each<[string, string, string[]]>([
    ["the file only has other line ends", "one\r\ntwo\r\n", ["cp mine.conf copy.txt", "printf 'one\\ntwo\\n' > mine.conf"]],
    ["git would commit the file as that copy", WHOLE, [`echo ${FOR_ALL} > copy.txt`]],
  ])("is taken out when %s", async (_what, text, lines) => {
    ignoreFiltered(text);
    const from = p.head();
    p.hook("pre-commit", IN_WORK_COMMIT, ...lines, "git -c core.autocrlf=false add copy.txt", "rm copy.txt");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(run).not.toHaveProperty("hookVersions");
    expect(p.output()).toContain("took copy.txt (it holds the same as mine.conf) out of it");
    expect(p.committedSince(from)).not.toContain("copy.txt");
  });
});

describe("a version only a hook staged", () => {
  const HOOKS = "a hook's version\n";

  it.each<[string, () => void]>([
    ["and their file holds it", () => { p.put("keep.txt", "theirs\n"); p.git("add", "keep.txt"); }],
    ["and their file holds more", () => { p.put("keep.txt", "theirs\n"); p.git("add", "keep.txt"); p.put("keep.txt", "more\n"); }],
    ["as a deletion", () => { p.git("rm", "-q", "keep.txt"); }],
    ["as a deletion, with a new file there", () => { p.git("rm", "-q", "--cached", "keep.txt"); }],
    ["as a permission", () => { p.git("update-index", "--chmod=+x", "keep.txt"); }],
    ["as a new file without content", () => { p.git("rm", "-q", "--cached", "keep.txt"); p.git("commit", "-qm", "gone"); p.git("add", "-N", "keep.txt"); }],
  ])("does not take the place of the one the person staged %s", async (_what, stage) => {
    stage();
    const before = p.stateOf(["keep.txt"]);
    const from = p.head();
    p.hook("pre-commit", IN_WORK_COMMIT,
      "[ -e keep.txt ] && cp -p keep.txt .git/mine",
      `printf "${HOOKS.trim()}\\n" > keep.txt`, "git add keep.txt", "rm keep.txt",
      "[ -e .git/mine ] && cp -p .git/mine keep.txt", "exit 0");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    const name = idOfText(HOOKS);
    expect([run.status, p.head()]).toEqual(["failed", from]);
    expect(p.stateOf(["keep.txt"])).toEqual(before);
    for (const text of [run.error!, p.output()]) {
      expect(text).toContain(`keep.txt: git cat-file -p ${name}`);
      expect(text).not.toMatch(/nowhere else|left (it|them) staged/);
    }
    expect(p.git("cat-file", "-p", name)).toBe(HOOKS);
  });

  it.each([
    ["above", "data", "data/x.txt"],
    ["below", "data/x.txt", "data"],
  ])("does not take the place of a file the person staged %s its path", async (_what, staged, path) => {
    p.put(staged, "theirs\n");
    p.git("add", staged);
    await rm(join(p.projectDir, "data"), { recursive: true, maxRetries: 10, retryDelay: 100 });
    p.put(path, "their file there\n");
    const before = p.git("ls-files", "-s", "--", "data");
    p.hook("pre-commit", IN_WORK_COMMIT, ...stagesItsOwn(path));
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(p.git("ls-files", "-s", "--", "data")).toBe(before);
    expect(run.error).toContain(`  ${path}: git cat-file -p ${idOfText("hook\n")}`);
    expect(run.error).not.toContain("still staged");
  });

  it("is staged where nothing else is, and the message says which one is", async () => {
    p.leaveUnsavedFiles();
    p.hook("pre-commit", IN_WORK_COMMIT,
      "for f in keep.txt other.txt notes.txt; do cp $f .git/mine; echo \"hook $f\" > $f; git add $f; cp .git/mine $f; done");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toContain("no file holds this version any more:\n  keep.txt\n  notes.txt\n  other.txt\n");
    expect(run.error).toMatch(/still staged[^\n]*:\n {2}notes\.txt\n {2}other\.txt\n/);
    expect(run.error).toMatch(/not staged[^]*:\n {2}keep\.txt: git cat-file -p /);
    expect(p.git("show", ":other.txt")).toBe("hook other.txt\n");
    expect(p.git("show", ":notes.txt")).toBe("hook notes.txt\n");
    expect(p.git("show", ":keep.txt")).toBe("the person's staged edit\n");
  });

  it("is not called staged when git's index can't be written", async () => {
    p.leaveUnsavedFiles();
    p.hook("pre-commit", IN_WORK_COMMIT, "echo hook > notes.txt", "git add notes.txt", "rm notes.txt", "touch .git/index.lock");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(run.error).toContain(`notes.txt: git cat-file -p ${idOfText("hook\n")}`);
    expect(run.error).not.toMatch(/still staged|left (it|them) staged/);
    expect(p.git("ls-files", "--", "notes.txt")).toBe("");
  });
});

describe("a file a hook staged and deleted that had the same content as another one", () => {
  const SAME = "the same in both of them\n";

  it.each<[string, string, string]>([
    ["unsaved, and so is the other", "notes.txt", "notes-copy.txt"],
    ["unsaved, and git ignores the other", "notes.txt", "backup/notes.txt"],
    ["unsaved, and git ignores the other by its name", "notes.txt", "notes.private"],
    ["ignored, and so is the other", "a.private", "notes.private"],
    ["ignored, and the other is in an ignored folder", "notes.private", "backup/notes.txt"],
    ["ignored, and the other is unsaved", "notes.private", "notes.txt"],
  ])("is no reason to refuse the commit: it was %s", async (_what, gone, other) => {
    p.put(".gitignore", "backup/\n*.private\n");
    p.git("add", ".gitignore");
    p.git("commit", "-qm", "ignore");
    p.put(gone, SAME);
    p.put(other, SAME);
    const from = p.head();
    p.hook("pre-commit", IN_WORK_COMMIT, `git add -f ${gone}`, `rm ${gone}`);
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(p.head()).not.toBe(from);
    expect(p.git("ls-files", "--with-tree=HEAD", "--", gone, other)).toBe("");
    expect(p.git("log", "--format=%H", `--find-object=${idOf(other)}`, "--all")).toBe("");
    expect(`${run.error ?? ""}${p.output()}`).not.toContain("no file holds this version");
    expect(p.read(other)).toBe(SAME);
  });
});

vi.setConfig({ testTimeout: 60_000 });

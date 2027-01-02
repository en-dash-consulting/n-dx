// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";
import type { RunRecord } from "../../src/schema/index.js";

/**
 * A `--keep-unsaved` run looks at what a commit would hold before git makes it,
 * so a file of the person's that a hook adds is in no commit, not even in one
 * that was made and replaced. Whole runs in a real repository.
 */

const SECRET = "PASSWORD=1\n";
/** A hook's `if` for the commit of the build's work only. */
const IN_WORK_COMMIT = "git diff --cached --quiet -- app.txt && exit 0";

/** Whether this git runs hooks that are set in its configuration. */
const HAS_CONFIGURED_HOOKS = ((): boolean => {
  const dir = mkdtempSync(join(tmpdir(), "hench-configured-hooks-"));
  spawnSync("git", ["init", "-q"], { cwd: dir });
  const { stdout } = spawnSync(
    "git", ["-c", "hook.probe.event=pre-commit", "-c", "hook.probe.command=true", "hook", "list", "pre-commit"], { cwd: dir, encoding: "utf-8" },
  );
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  return stdout.includes("probe");
})();

let p: KeepUnsavedProject;

beforeEach(async () => {
  p = await setupKeepUnsavedProject("hench-keep-look-");
  p.put(".gitignore", `${p.read(".gitignore")}secret.env\n`);
  p.git("commit", "-qam", "ignore one");
  p.put("secret.env", SECRET);
});
afterEach(async () => { await p.dispose(); });

/** Every object of every commit git ever made here, the ones no branch leads to any more included. */
const blobsEverCommitted = (): string[] => {
  const made = [...new Set(p.git("log", "-g", "--format=%H", "HEAD").split("\n").filter(Boolean))];
  return made.flatMap((commit) => p.git("ls-tree", "-r", commit).split("\n").filter(Boolean).map((line) => line.split(/\s/)[2]!));
};
const idOf = (path: string): string => p.git("hash-object", "--", path).trim();
const configure = (name: string, event: string, command: string): void => {
  p.git("config", `hook.${name}.event`, event);
  p.git("config", `hook.${name}.command`, command);
};
const script = (path: string, ...lines: string[]): string => {
  p.put(path, ["#!/bin/sh", ...lines, ""].join("\n"));
  chmodSync(join(p.projectDir, path), 0o755);
  return join(p.projectDir, path);
};

describe("a file of the person's that a hook adds is in no commit git ever made", () => {
  const ADDS = ["git add -f secret.env", "git add -A"];

  it.each([true, false])("nor does a post-commit hook see one (other files unsaved: %s)", async (withUnsaved) => {
    if (withUnsaved) p.leaveUnsavedFiles();
    p.put(".rex/pending-proposals.json", "[]\n");
    p.hook("pre-commit", ...(withUnsaved ? ADDS : ADDS.slice(0, 1)));
    p.hook("post-commit", "git ls-tree -r --name-only HEAD >> .git/seen");
    const secret = idOf("secret.env");
    const draft = withUnsaved ? idOf("notes.txt") : secret;
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(blobsEverCommitted()).not.toContain(secret);
    expect(blobsEverCommitted()).not.toContain(draft);
    expect(p.read(".git/seen")).toContain("app.txt");
    expect(p.read(".git/seen")).not.toMatch(/secret\.env|notes\.txt/);
  });

  it("when the agent commits for itself and n-dx adds the task's completion", async () => {
    await p.setAutoCommit(true);
    p.git("commit", "-qam", "test: autoCommit");
    p.leaveUnsavedFiles();
    p.cli.script(p.agent(() => {
      p.git("add", "new.txt");
      p.git("commit", "-qm", "feat: the app", "-m", "N-DX-Item: task-1", "--", "app.txt", "new.txt");
      p.hook("pre-commit", ...ADDS);
    }, null));

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(blobsEverCommitted()).not.toContain(idOf("secret.env"));
    expect(blobsEverCommitted()).not.toContain(idOf("notes.txt"));
  });

  it("when the project keeps its hooks in a folder of its own, where one starts another", async () => {
    p.leaveUnsavedFiles();
    script(".husky/pre-commit", "echo mine >> .git/order", ...ADDS);
    script(".husky/_/pre-commit", '. "$(dirname "$0")/h"');
    p.put(".husky/_/h", 'sh "$(dirname "$(dirname "$0")")/$(basename "$0")" "$@"\n');
    p.git("add", ".husky");
    p.git("commit", "-qm", "hooks");
    p.git("config", "core.hooksPath", ".husky/_");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(p.read(".git/order")).toBe("mine\n");
    expect(blobsEverCommitted()).not.toContain(idOf("secret.env"));
    expect(blobsEverCommitted()).not.toContain(idOf("notes.txt"));
  });

  it.skipIf(!HAS_CONFIGURED_HOOKS)("when the hook is set in git's configuration alone", async () => {
    p.leaveUnsavedFiles();
    configure("mine", "pre-commit", script(".git/mine.sh", "echo mine >> .git/order", ...ADDS));
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(p.read(".git/order")).toBe("mine\n");
    expect(blobsEverCommitted()).not.toContain(idOf("secret.env"));
    expect(blobsEverCommitted()).not.toContain(idOf("notes.txt"));
  });
});

describe("a copy the build made is not in a commit n-dx makes before its own check either", () => {
  const COPIES = [["secret.env", SECRET], ["notes.txt", "the person's notes\n"]] as const;

  it.each(COPIES)("when it is among the review's repairs (%s)", async (original, content) => {
    p.leaveUnsavedFiles();
    const unsavedBefore = await p.start();
    const from = p.head();
    const { commitReviewRepairsIfNeeded } = await import("../../src/agent/lifecycle/shared.js");
    p.put("app.txt", "repaired\n");
    p.put("copy.txt", content);
    const record = { id: "run-1", taskId: "task-1", unsavedBefore, review: { repairedFiles: ["app.txt", "copy.txt"] } };

    await expect(commitReviewRepairsIfNeeded(p.projectDir, record as unknown as RunRecord))
      .rejects.toThrow(`copy.txt (it holds the same as ${original})`);

    expect(p.head()).toBe(from);
    expect(blobsEverCommitted()).not.toContain(idOf("copy.txt"));
    expect(p.read("app.txt")).toBe("repaired\n");
    await p.end();
  });

  it.each(COPIES)("when the agent staged it and the commit timer runs out (%s)", async (original, content) => {
    p.leaveUnsavedFiles();
    const unsavedBefore = await p.start();
    const from = p.head();
    const { startCommitMsgWatcher } = await import("../../src/agent/lifecycle/commit-msg-watcher.js");
    p.put("app.txt", "the run's change\n");
    p.put("copy.txt", content);
    p.git("add", "app.txt", "copy.txt");
    const watcher = startCommitMsgWatcher({ projectDir: p.projectDir, timeoutMs: 1, unsavedBefore });
    p.put(".hench-commit-msg.txt", "feat: the app\n");

    await vi.waitFor(() => expect(p.output()).toContain("Auto-commit"), { timeout: 20_000 });
    watcher.cancel();

    expect(p.output()).toContain(`copy.txt (it holds the same as ${original})`);
    expect([watcher.didAutoCommit(), p.head()]).toEqual([false, from]);
    expect(blobsEverCommitted()).not.toContain(idOf("copy.txt"));
    await p.end();
  });
});

describe("the project's own hooks", () => {
  const say = (name: string): string => `echo ${name} >> .git/order`;
  const inFolder = (): void => {
    for (const name of ["pre-commit", "prepare-commit-msg", "commit-msg", "post-commit"]) p.hook(name, say(name));
  };

  it("run once and in their order, and get their arguments", async () => {
    inFolder();
    p.hook("commit-msg", say("commit-msg"), 'grep -q "feat: the app" "$1" || exit 1');
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(p.read(".git/order").split("\n")).toEqual(["pre-commit", "prepare-commit-msg", "commit-msg", "post-commit", ""]);
  });

  it.skipIf(!HAS_CONFIGURED_HOOKS)("run so with others set in git's configuration", async () => {
    inFolder();
    configure("first", "pre-commit", say("first"));
    configure("last", "post-commit", say("last"));
    p.cli.script(p.agent());

    await p.run({ keepUnsaved: true });

    expect(p.read(".git/order").split("\n").slice(0, 2)).toEqual(["first", "pre-commit"]);
    expect(p.read(".git/order").split("\n").filter(Boolean).sort())
      .toEqual(["commit-msg", "first", "last", "post-commit", "pre-commit", "prepare-commit-msg"]);
  });

  it("can still say no, and the build says what they said", async () => {
    const from = p.head();
    p.hook("pre-commit", "echo 'the lint failed' >&2", "exit 3");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, p.head()]).toEqual(["failed", from]);
    expect(run.error).toContain("the lint failed");
  });

  it("see the project's own setting for the hooks folder", async () => {
    p.hook("pre-commit", "git config core.hooksPath > .git/path");
    p.cli.script(p.agent());

    await p.run({ keepUnsaved: true });

    expect(p.read(".git/path").trim()).toBe(p.git("config", "core.hooksPath").trim());
  });
});

describe("what a hook stages", () => {
  it.each([
    ["what git ignored", "secret.env"],
    ["an unsaved draft", "notes.txt"],
  ])("into a file git tracks is not committed when it is %s: the build's own version is", async (_what, original) => {
    p.leaveUnsavedFiles();
    p.hook("pre-commit", IN_WORK_COMMIT, `cp ${original} app.txt`, "git add app.txt");
    p.cli.script(p.agent());

    await p.run({ keepUnsaved: true });

    expect(p.git("show", "HEAD:app.txt")).toBe("the run's change\n");
    expect(blobsEverCommitted()).not.toContain(idOf(original));
    expect(p.output()).toContain(`took the hook's app.txt (it holds the same as ${original}) out of it`);
  });

  it("and deletes from disk is taken out while the person's file still holds it", async () => {
    p.hook("pre-commit", IN_WORK_COMMIT, "cp secret.env copied.env", "git add copied.env", "rm copied.env");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, run.error]).toEqual(["completed", undefined]);
    expect(blobsEverCommitted()).not.toContain(idOf("secret.env"));
    expect(p.staged()).toEqual([]);
  });

  const MOVES = ["mv secret.env moved.env", "git add moved.env", "rm moved.env"];
  const TAKES = ["git add -f secret.env", "rm secret.env"];
  it.each([
    ["a file git ignored, under another name", false, "moved.env", MOVES, SECRET],
    ["a file git ignored, under another name", true, "moved.env", MOVES, SECRET],
    ["a file git ignored", false, "secret.env", TAKES, SECRET],
    ["a file git ignored", true, "secret.env", TAKES, SECRET],
    ["an unsaved draft", true, "notes.txt", ["git add notes.txt", "rm notes.txt"], "the person's notes\n"],
  ])("and deletes, %s (other files unsaved: %s), keeps n-dx from committing when it is in no file any more", async (_what, withUnsaved, path, lines, content) => {
    if (withUnsaved) p.leaveUnsavedFiles();
    const from = p.head();
    p.hook("pre-commit", IN_WORK_COMMIT, ...lines);
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, p.head()]).toEqual(["failed", from]);
    expect(run.error).toMatch(new RegExp(`no file holds this version any more:\\n {2}${path.replace(".", "\\.")}[^]*still staged[^\\n]*:\\n {2}${path.replace(".", "\\.")}$`, "m"));
    expect(p.git("show", `:${path}`)).toBe(content);
    expect(p.read("app.txt")).toBe("the run's change\n");
  });

  it("stays staged when the person's own version is too: theirs is not replaced, and git's name for the other is said", async () => {
    p.put("keep.txt", "the person's first edit\n");
    p.git("add", "keep.txt");
    p.put("keep.txt", "the person's second edit\n");
    const second = idOf("keep.txt");
    p.hook("pre-commit", "git add keep.txt", "rm keep.txt");
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect(run.status).toBe("failed");
    expect(p.git("show", ":keep.txt")).toBe("the person's first edit\n");
    expect(p.output()).toContain(`  keep.txt: git cat-file -p ${second}`);
    expect(run.error).toContain(`  keep.txt: git cat-file -p ${second}`);
    expect(p.git("cat-file", "blob", second)).toBe("the person's second edit\n");
  });
});

describe("when the look can't be finished", () => {
  /** What git needs to write the index is taken. */
  const LOCKS = ["git add -f secret.env", 'touch "$GIT_INDEX_FILE.lock"'];

  it("there is no commit of the build's work, and the build fails and says so", async () => {
    p.leaveUnsavedFiles();
    const from = p.head();
    p.hook("pre-commit", ...LOCKS);
    p.cli.script(p.agent());

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, p.head()]).toEqual(["failed", from]);
    expect(run.error!.match(/could not check what its commit would hold/g)).toHaveLength(1);
    expect(p.read("app.txt")).toBe("the run's change\n");
  });

  it("there is no commit of the task's completion either, and the build fails", async () => {
    await p.setAutoCommit(true);
    p.git("commit", "-qam", "test: autoCommit");
    p.leaveUnsavedFiles();
    let theirs = "";
    p.cli.script(p.agent(() => {
      p.git("add", "new.txt");
      p.git("commit", "-qm", "feat: the app", "--", "app.txt", "new.txt");
      theirs = p.head();
      p.hook("pre-commit", ...LOCKS);
    }, null));

    const run = await p.run({ keepUnsaved: true });

    expect([run.status, p.head()]).toEqual(["failed", theirs]);
    expect(run.error).toContain("could not check what its commit would hold");
  });

  it("there is no commit of the plan, and the build does not start", async () => {
    p.put(".rex/pending-proposals.json", "[]\n");
    const from = p.head();
    p.hook("pre-commit", ...LOCKS);

    await expect(p.start()).rejects.toThrow("the pre-run step stopped");

    expect(p.head()).toBe(from);
    expect(p.output()).toContain("could not check what its commit would hold");
    await p.end();
  });
});

describe("git without hooks", () => {
  it.skipIf(!HAS_CONFIGURED_HOOKS)("runs none that is set in its configuration either", async () => {
    const { execGitMutation } = await import("../../src/process/git-mutation.js");
    for (const event of ["pre-commit", "prepare-commit-msg", "commit-msg", "post-commit", "post-rewrite", "reference-transaction", "post-index-change"]) {
      configure(`mine-${event}`, event, `echo ${event} >> '${join(p.projectDir, ".git", "ran")}'`);
    }
    const empty = join(p.projectDir, ".git", "none");
    mkdirSync(empty);
    writeFileSync(join(p.projectDir, "app.txt"), "again\n");

    await execGitMutation(p.projectDir, ["commit", "-q", "--amend", "--no-edit", "--", "app.txt"], 30_000, undefined, { hooksPath: empty });

    expect(existsSync(join(p.projectDir, ".git", "ran"))).toBe(false);
  });
});

vi.setConfig({ testTimeout: 60_000 });

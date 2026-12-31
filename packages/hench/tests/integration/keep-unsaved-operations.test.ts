// @vitest-isolate: setupKeepUnsavedProject mocks child_process, which the scan of this file cannot see.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { gitMayFail, setupKeepUnsavedProject, type KeepUnsavedProject } from "../helpers/keep-unsaved-project.js";
import type { ScriptedTurn } from "../helpers/scripted-claude-cli.js";

/**
 * A merge, a pick or a conflict somebody starts while a `--keep-unsaved` build
 * runs. Its files are in git's index, and the commit that ends it takes what is
 * there: n-dx leaves the index alone and says so.
 */

let p: KeepUnsavedProject;

beforeEach(async () => { p = await setupKeepUnsavedProject("hench-keep-operations-"); });
afterEach(async () => { await p.dispose(); });

/** A branch with a new file, and one that conflicts with this branch's `other.txt` unless `clean`. */
function branch({ clean = false } = {}): void {
  const on = p.git("rev-parse", "--abbrev-ref", "HEAD").trim();
  p.git("checkout", "-qb", "feature");
  p.put("feature.txt", "the feature\n");
  if (!clean) p.put("other.txt", "the feature's other\n");
  p.git("add", "-A");
  p.git("commit", "-qm", "the feature");
  p.git("checkout", "-q", on);
  p.put("other.txt", "this branch's other\n");
  p.git("commit", "-qam", "this branch");
  p.put("notes.txt", "the person's notes\n");
}

/** Stashed edits of `other.txt`, which conflicts with this branch now, and of `keep.txt`. */
function stashed(): void {
  p.put("other.txt", "stashed other\n");
  p.put("keep.txt", "stashed keep\n");
  p.git("stash", "-q");
  p.put("other.txt", "this branch's other\n");
  p.git("commit", "-qam", "this branch");
  p.put("notes.txt", "the person's notes\n");
}

const git = (...args: string[]) => (): void => gitMayFail(p.projectDir, ...args);
const index = (): string => p.git("ls-files", "-s");
/** An agent that does `during` and then fails. */
const failing = (during: () => void): ScriptedTurn => (call) => {
  during();
  return { ...p.idle(call), code: 1 };
};
const LEFT = "so n-dx left everything that is staged as it is";

describe("the index of an operation somebody started while the build ran", () => {
  it.each<[string, string, () => void, () => void]>([
    ["a merge with a conflict", "Git is in the middle of a merge in this folder", branch, git("merge", "feature")],
    ["a merge that waits for its commit", "Git is in the middle of a merge in this folder",
      () => branch({ clean: true }), git("merge", "--no-ff", "--no-commit", "feature")],
    ["a cherry-pick with a conflict", "Git is in the middle of a cherry-pick in this folder", branch, git("cherry-pick", "feature")],
    ["a stash put back with a conflict", "Files in this folder have conflicts that are not resolved", stashed, git("stash", "pop")],
  ])("%s is as it was when the build ends", async (_name, words, before, start) => {
    before();
    let then = "";
    p.cli.script(failing(() => { start(); then = index(); }));

    const { runs } = await p.cmd();

    expect(runs.map((run) => run.status)).toEqual(["failed"]);
    expect(then).not.toBe("");
    expect(index()).toBe(then);
    expect(p.output().split(LEFT)).toHaveLength(2);
    expect(p.output()).toContain(`⚠ ${words}, ${LEFT}`);
  });

  it("lets the merge be finished with everything the other branch has", async () => {
    branch();
    p.cli.script(failing(git("merge", "feature")));
    await p.cmd();

    p.put("other.txt", "resolved\n");
    p.git("add", "other.txt");
    p.git("commit", "-qm", "merged");

    expect(p.git("show", "HEAD:feature.txt")).toBe("the feature\n");
    expect(p.git("log", "-1", "--format=%P").trim().split(" ")).toHaveLength(2);
  });

  it("names a file of the person's, and one git ignored, that is staged in it, also under another name", async () => {
    branch();
    p.put(".git/info/exclude", "secret.env\n");
    p.put("secret.env", "PASSWORD=the-persons-own\n");
    p.cli.script(failing(() => {
      git("merge", "feature")();
      p.put("copied.txt", "PASSWORD=the-persons-own\n");
      p.git("add", "copied.txt", "notes.txt");
      p.git("add", "-f", "secret.env");
    }));

    await p.cmd();

    expect(p.output()).toMatch(
      /staged now, and they were unsaved before the build or ignored by git:\n {2}copied\.txt \(it holds the same as secret\.env\)\n {2}notes\.txt\n {2}secret\.env\n/,
    );
  });

  it("is not taken for one when the conflict was there at the start", async () => {
    stashed();
    git("stash", "pop")();
    const conflict = p.git("ls-files", "-u");
    expect(conflict).not.toBe("");
    p.cli.script(p.agent());

    const { runs } = await p.cmd();

    expect(runs.map((run) => run.status)).toEqual(["completed"]);
    expect(p.git("ls-files", "-u")).toBe(conflict);
    expect(p.output()).not.toContain(LEFT);
    expect(existsSync(join(p.projectDir, "new.txt"))).toBe(true);
  });
});

vi.setConfig({ testTimeout: 60_000 });

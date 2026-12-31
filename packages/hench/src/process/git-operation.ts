/**
 * Whether git is mid-operation, for the steps that must not commit through
 * one: the fail-forward commit, folding a task's completion into its work
 * commit, and a whole `--keep-unsaved` run, which does not start then.
 *
 * @module hench/process/git-operation
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { execStdout } from "./exec.js";

/** Git state files that mean an operation is mid-flight. */
const IN_PROGRESS_REFS = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"] as const;
const IN_PROGRESS_DIRS = ["rebase-merge", "rebase-apply"] as const;

async function git(projectDir: string, args: string[]): Promise<string> {
  return execStdout("git", args, { cwd: projectDir, timeout: 15_000 });
}

/**
 * Whether a merge, rebase, cherry-pick or revert is mid-flight.
 *
 * `git rev-parse --git-path` resolves each name inside the real git directory,
 * which is a file rather than a directory in a linked worktree — so asking git
 * is the only way to get this right in a worktree.
 */
export async function operationInProgress(projectDir: string): Promise<string | null> {
  for (const ref of IN_PROGRESS_REFS) {
    try {
      // `rev-parse -q --verify` exits non-zero AND prints nothing when the ref
      // is absent. The exit code does not always surface as a throw here, so
      // the emptiness of the output is what decides — testing only for a throw
      // reported every clean repository as mid-merge.
      const sha = (await git(projectDir, ["rev-parse", "-q", "--verify", ref])).trim();
      if (sha) return ref;
    } catch {
      // Not present — which is the normal case.
    }
  }
  for (const dir of IN_PROGRESS_DIRS) {
    try {
      // `--path-format=absolute` so the answer does not depend on this
      // process's cwd, which is not the project directory.
      const path = (await git(projectDir, [
        "rev-parse", "--path-format=absolute", "--git-path", dir,
      ])).trim();
      if (path && existsSync(path)) return dir;
    } catch {
      // Treated as not in progress.
    }
  }
  return null;
}

/**
 * What git is in the middle of here, in a person's words, or null. Only reads.
 * Unlike {@link operationInProgress} it tells `git am` from a rebase, and sees
 * the picks still to come of a cherry-pick or revert of several commits.
 */
export async function operationName(projectDir: string): Promise<string | null> {
  // The worktree's own directory: a linked worktree has its own operations.
  const gitDir = (await git(projectDir, ["rev-parse", "--absolute-git-dir"])).trim();
  if (!gitDir) return null;
  // Before the refs: a stopped rebase can leave CHERRY_PICK_HEAD too.
  if (existsSync(join(gitDir, "rebase-merge"))) return "rebase";
  if (existsSync(join(gitDir, "rebase-apply"))) {
    return existsSync(join(gitDir, "rebase-apply", "applying")) ? "patch" : "rebase";
  }
  const ref = await operationInProgress(projectDir);
  if (ref === "MERGE_HEAD") return "merge";
  if (ref === "CHERRY_PICK_HEAD") return "cherry-pick";
  if (ref === "REVERT_HEAD") return "revert";
  const todo = join(gitDir, "sequencer", "todo");
  if (!existsSync(todo)) return null;
  return /^\s*revert\b/m.test(readFileSync(todo, "utf-8")) ? "revert" : "cherry-pick";
}

/** Why a `--keep-unsaved` run cannot start here now, or undefined. */
export async function gitOperationRefusal(projectDir: string): Promise<string | undefined> {
  const name = await operationName(projectDir);
  return name === null
    ? undefined
    : `Git is in the middle of a ${name} in this folder. Finish it or cancel it, then start the build again.`;
}

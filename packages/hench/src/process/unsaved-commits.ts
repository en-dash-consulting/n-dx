/**
 * The commits of a `--keep-unsaved` run: none holds a file that was unsaved
 * before, or one git ignored before, whatever a hook adds; and a run that does
 * not commit leaves the index as it found it.
 *
 * @module hench/process/unsaved-commits
 */

import { copyFile } from "node:fs/promises";
import type { UnsavedFile } from "../schema/index.js";
import { info } from "../types/output.js";
import { execStdout, getCurrentHead } from "./exec.js";
import { execCheckedGit, execGitMutation } from "./git-mutation.js";
import { operationName } from "./git-operation.js";
import { resetEntries, withScratchIndex } from "./scratch-index.js";
import { readTreeFacts } from "./tree-files.js";
import {
  INTENT_TO_ADD, listDirtyEntries, pathsChangedFrom, readCommitEntries, recordedPaths, stagedPathsExcept,
} from "./unsaved-files.js";
import { wasIgnored } from "./unsaved-ignored.js";
import { sameAs } from "./unsaved-messages.js";
import { commitTimeout, draftOf, keepUnsavedStart } from "./unsaved-start.js";

const GIT_TIMEOUT = 30_000;

/** Commits of the entries in git's stash, newest first. */
export async function readStash(projectDir: string): Promise<string[]> {
  return (await execStdout("git", ["stash", "list", "--format=%H"], { cwd: projectDir, timeout: GIT_TIMEOUT }))
    .split("\n").filter(Boolean);
}

/** Whether git's stash got an entry since the invocation started. */
export async function stashedSinceStart(projectDir: string): Promise<boolean> {
  const start = keepUnsavedStart(projectDir);
  if (!start) return false;
  const before = new Set(start.stash);
  return (await readStash(projectDir)).some((commit) => !before.has(commit));
}

/**
 * Those of `paths` that hold in HEAD what an ignored file held, or what an
 * unsaved one did and n-dx did not mean to commit (`own`), each with that file.
 */
async function copiesAmong(projectDir: string, paths: readonly string[], own: ReadonlySet<string>): Promise<Map<string, string>> {
  const copies = new Map<string, string>();
  const start = keepUnsavedStart(projectDir);
  if (!start || paths.length === 0 || start.ignored.held.size + start.theirs.size === 0) return copies;
  const { root } = await readTreeFacts(projectDir);
  const entries = await readCommitEntries(root, getCurrentHead(root));
  for (const path of paths) {
    const object = entries.get(path)?.split(" ")[1];
    if (object === undefined) continue;
    const original = start.ignored.held.get(object) ?? (own.has(path) ? undefined : await draftOf(projectDir, object));
    if (original !== undefined) copies.set(path, original);
  }
  return copies;
}

/**
 * Put right what a hook did to a commit n-dx just made. Called after each one.
 *
 * - A recorded file it holds (a hook ran `git add -u`), or one git ignored
 *   before, is taken out at once: the same commit again, with the file as it
 *   was in `before`, hooks off. So is what one of them held, under another name.
 * - The entries of its other files in the real index are set to what it holds.
 *   The commit was made from a temporary index, so a hook that formats and
 *   stages changed only that one. No recorded file's entry is touched.
 *
 * @param before What HEAD was before the commit; undefined when there was none.
 * @param own Repository paths n-dx meant to commit. A copy of an unsaved file
 *   among them is the build's work and stays; `KeepUnsavedChecks` names it.
 */
export async function settleOwnCommit(
  projectDir: string,
  before: string | undefined,
  recorded: ReadonlyArray<Pick<UnsavedFile, "path"> & Partial<UnsavedFile>>,
  own: readonly string[] = [],
): Promise<void> {
  const ignored = keepUnsavedStart(projectDir)?.ignored;
  if ((recorded.length === 0 && !ignored) || getCurrentHead(projectDir) === before) return;
  const isTheirs = recordedPaths(recorded);
  await withScratchIndex(projectDir, async (scratch) => {
    const { env, noHooks } = scratch;
    // Before a first commit there was the empty tree, which git knows without storing it.
    const tree = before
      ?? (await execCheckedGit(projectDir, ["hash-object", "-t", "tree", "--stdin"], GIT_TIMEOUT)).stdout.trim();
    const holds = await pathsChangedFrom(projectDir, tree);
    const kept = (path: string): boolean => !isTheirs(path) && !(ignored && wasIgnored(ignored, path));
    const named = holds.filter((path) => !kept(path));
    const copies = await copiesAmong(projectDir, holds.filter(kept), new Set(own));
    const swept = [...named, ...copies.keys()];
    if (swept.length > 0) {
      await execGitMutation(projectDir, ["read-tree", "HEAD"], GIT_TIMEOUT, env, { hooksPath: noHooks });
      await resetEntries(projectDir, swept, scratch, { tree, env });
      await execGitMutation(
        projectDir,
        ["commit", "-q", "--amend", "--allow-empty", "--no-edit", "--cleanup=verbatim"],
        GIT_TIMEOUT,
        env,
        { hooksPath: noHooks },
      );
      const theirs = named.filter(isTheirs).length;
      const what = [
        ...(theirs > 0 ? [`${theirs} file(s) that were unsaved before the build`] : []),
        ...(named.length > theirs ? [`${named.length - theirs} file(s) that git ignored before the build`] : []),
        ...[...copies].map(([path, original]) => sameAs(path, original)),
      ].join(" and ");
      info(`⚠ A commit hook added files to n-dx's commit; n-dx took ${what} out of it.`);
    }

    // One git ignored goes out of the index as well, where the hook put it.
    const settled = new Set(holds.filter((path) => !isTheirs(path)));
    const behind = (await stagedPathsExcept(projectDir, [])).filter((path) => settled.has(path));
    if (behind.length === 0) return;
    try {
      await resetEntries(projectDir, behind, scratch);
    } catch (err) {
      info(`⚠ Git's index could not be brought up to date with the commit: ${(err as Error).message}`);
    }
  });
}

/**
 * Commit what the run staged, with the message in `messageFile`.
 *
 * Without a record this is the plain `git commit -F` it always was, which takes
 * the whole index. With one, it takes a copy of the index in which the recorded
 * paths are as in HEAD, so what the person had staged is left out and stays
 * staged in the real one. Naming paths to `git commit` instead would commit
 * them as they are on disk, not as staged: a `git rm --cached` would be undone.
 */
export async function commitStagedWork(
  projectDir: string,
  messageFile: string,
  recorded: readonly UnsavedFile[] | undefined,
): Promise<void> {
  const args = ["commit", "-F", messageFile];
  const timeout = commitTimeout(projectDir);
  const before = getCurrentHead(projectDir);
  if (!recorded?.length) {
    await execGitMutation(projectDir, args, timeout);
    return settleOwnCommit(projectDir, before, []);
  }

  const paths = await stagedPathsExcept(projectDir, recorded);
  if (paths.length === 0) throw new Error("nothing is staged besides the files that were unsaved before the run");
  // A commit now would conclude the operation without the recorded paths' side of it.
  const operation = await operationName(projectDir);
  if (operation) {
    throw new Error(`git is in the middle of a ${operation}, and a commit now would leave out the files that were unsaved before the run`);
  }
  await withScratchIndex(projectDir, async (scratch) => {
    await copyFile(scratch.realIndex, scratch.index);
    await resetEntries(projectDir, recorded.map(({ path }) => path), scratch, { env: scratch.env });
    await execGitMutation(projectDir, args, timeout, scratch.env);
  });
  await settleOwnCommit(projectDir, before, recorded, paths);
}

/**
 * Unstage what the run staged and did not commit. At the start the index held
 * nothing but the recorded files besides what HEAD holds, so every other entry
 * goes back to HEAD's. The files stay as they are.
 */
export async function unstageOwnWork(projectDir: string, recorded: readonly UnsavedFile[]): Promise<void> {
  const isTheirs = recordedPaths(recorded);
  const staged = (await listDirtyEntries(projectDir))
    .filter((entry) => (entry.staged || entry.index === INTENT_TO_ADD) && !isTheirs(entry.path))
    .map((entry) => entry.path);
  if (staged.length === 0) return;
  await withScratchIndex(projectDir, (scratch) => resetEntries(projectDir, staged, scratch));
}

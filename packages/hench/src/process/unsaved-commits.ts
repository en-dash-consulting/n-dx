/**
 * The commits of a `--keep-unsaved` run: none holds a file that was unsaved
 * before, or one git ignored before, whatever a hook adds; and a run that does
 * not commit leaves the index as it found it.
 *
 * @module hench/process/unsaved-commits
 */

import { copyFile, lstat, readlink } from "node:fs/promises";
import { join } from "node:path";
import type { UnsavedFile } from "../schema/index.js";
import { info } from "../types/output.js";
import { busyIndex, isConflict, sayIndexLeftAlone } from "./busy-index.js";
import { carefulStop, toItsEnd } from "./careful-stop.js";
import { execStdout, getCurrentHead } from "./exec.js";
import { execCheckedGit, execGitMutation } from "./git-mutation.js";
import { operationName } from "./git-operation.js";
import { RunInterruptedError } from "./run-interrupt.js";
import { resetEntries, withScratchIndex } from "./scratch-index.js";
import { readTreeFacts } from "./tree-files.js";
import {
  INTENT_TO_ADD, listAllEntries, pathsChangedFrom, readCommitEntries, recordedPaths, stagedPathsExcept, type DirtyEntry,
} from "./unsaved-files.js";
import { objectId, objectsWhenCommitted, readObjectFormat, type ObjectFormat } from "./unsaved-history.js";
import { wasIgnored } from "./unsaved-ignored.js";
import { formatLeftStaged, sameAs } from "./unsaved-messages.js";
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

type Recorded = ReadonlyArray<Pick<UnsavedFile, "path"> & Partial<UnsavedFile>>;

/** The parents and the message of a commit; neither without one. */
async function readCommit(projectDir: string, commit: string | undefined): Promise<{ parents: string[]; message: string }> {
  if (!commit) return { parents: [], message: "" };
  const { stdout } = await execCheckedGit(projectDir, ["cat-file", "commit", commit], GIT_TIMEOUT);
  const end = stdout.indexOf("\n\n");
  const head = end === -1 ? stdout : stdout.slice(0, end);
  return { parents: [...head.matchAll(/^parent (\S+)$/gm)].map((match) => match[1]!), message: stdout.slice(head.length) };
}

/** HEAD's moves as its reflog has them, the newest first. None without a commit or a reflog. */
async function readMoves(projectDir: string, head: string | undefined): Promise<string[]> {
  if (!head) return [];
  const args = ["log", "-g", "-500", "--no-show-signature", "--date=raw", "--format=%H %gd %gs", "HEAD"];
  return (await execCheckedGit(projectDir, args, GIT_TIMEOUT)).stdout.split("\n").filter(Boolean);
}

/** A move that is a commit being made or amended. A stash, a reset on the spot and a switch move HEAD too. */
const MAKES_COMMIT = /^\S+ HEAD@\{[^}]*\} commit(?: \(\w+\))?:/;

/**
 * The commits git made at HEAD since the move `since`, each once. Undefined
 * without a reflog, which says nothing; none when `since` is gone from it.
 */
async function commitsMade(projectDir: string, since: string | undefined): Promise<string[] | undefined> {
  const moves = await readMoves(projectDir, "HEAD");
  if (since === undefined && moves.length === 0) return undefined;
  const fresh = moves.slice(0, since === undefined ? undefined : Math.max(moves.lastIndexOf(since), 0));
  return [...new Set(fresh.filter((move) => MAKES_COMMIT.test(move)).map((move) => move.split(" ")[0]!))];
}

/**
 * Whether `commit` can be the one n-dx tried to make: it follows `before`, or
 * takes its place when n-dx amended. After a commit that was stopped such a one
 * can be the person's, so it must name n-dx as well.
 */
async function isLikeOwn(
  projectDir: string, commit: string, before: string | undefined, how: { amends: boolean; isStopped: boolean },
): Promise<boolean> {
  const { parents, message } = await readCommit(projectDir, commit);
  const expected = how.amends ? (await readCommit(projectDir, before)).parents : before ? [before] : [];
  return parents.join() === expected.join() && (!how.isStopped || /^N-DX(-\w+)?: /m.test(message));
}

/** Whether git was ended, by a signal or its time limit, and did not say no itself. */
function wasStopped(err: unknown): boolean {
  return err instanceof RunInterruptedError || (err as { code?: unknown } | undefined)?.code === "ETIMEDOUT";
}

/** What is staged now, by path. */
async function readStaged(projectDir: string): Promise<Map<string, DirtyEntry>> {
  const { root } = await readTreeFacts(projectDir);
  return new Map((await listAllEntries(projectDir, root)).entries.filter(isStaged).map((entry) => [entry.path, entry]));
}

/**
 * Make a commit of n-dx's own, then put right what its hooks did to it. Git
 * makes none when it refuses; one that was stopped can have made it, and have
 * been in a later hook. That one counts as made, as it does for git when such
 * a hook fails. Nothing but `commit` in a run without the option.
 *
 * @param opts.own See {@link settleOwnCommit}.
 * @param opts.amends Whether `commit` amends the commit HEAD is at.
 */
export async function commitAndSettle(
  projectDir: string,
  commit: () => Promise<void>,
  recorded: Recorded,
  opts: { own?: readonly string[]; amends?: boolean } = {},
): Promise<void> {
  if (recorded.length === 0 && !keepUnsavedStart(projectDir)) return commit();
  const before = getCurrentHead(projectDir);
  const move = (await readMoves(projectDir, before))[0];
  const staged = await readStaged(projectDir);
  // Whether n-dx's commit was made, and it is put right when it still is as n-dx made it. The person can
  // have amended it, made it again or put another on top: theirs is never written again. What a hook put
  // into n-dx's then is found by the checks after it.
  const settle = async (isStopped: boolean): Promise<boolean> => {
    const head = getCurrentHead(projectDir);
    if (head === undefined || head === before) return false;
    const made = await commitsMade(projectDir, move) ?? [head];
    const isOwn = (commit: string): Promise<boolean> =>
      isLikeOwn(projectDir, commit, before, { amends: opts.amends ?? false, isStopped });
    if (made.length === 1 && made[0] === head && await isOwn(head)) {
      await settleOwnCommit(projectDir, before, recorded, { own: opts.own ?? [], staged, made: head });
      return true;
    }
    for (const commit of made) if (await isOwn(commit)) return true;
    return false;
  };
  const start = keepUnsavedStart(projectDir);
  if (start) start.settling = { before };
  try {
    await toItsEnd(async () => {
      try {
        await commit();
      } catch (err) {
        if (wasStopped(err) && await settle(true)) return;
        throw err;
      }
      await settle(false);
    });
  } finally {
    delete start?.settling;
  }
}

/**
 * Make the commit HEAD is at again, from the index `env` names. A signal can
 * have ended that git before or after it did so: HEAD says which.
 */
async function amendOwnCommit(projectDir: string, made: string | undefined, env: NodeJS.ProcessEnv, noHooks: string): Promise<boolean> {
  if (getCurrentHead(projectDir) !== made) return false;
  const signals = carefulStop()?.signals;
  try {
    const args = ["commit", "-q", "--amend", "--allow-empty", "--no-edit", "--cleanup=verbatim"];
    await execGitMutation(projectDir, args, GIT_TIMEOUT, env, { hooksPath: noHooks });
  } catch (err) {
    const head = getCurrentHead(projectDir);
    if (carefulStop()?.signals === signals || head === undefined) throw err;
    if (head === made) return amendOwnCommit(projectDir, made, env, noHooks);
  }
  return true;
}

/**
 * Put right what a hook did to a commit n-dx just made, while HEAD is at it.
 *
 * - A recorded file it holds (a hook ran `git add -u`), or one git ignored
 *   before, is taken out at once: the same commit again, with the file as it
 *   was in `before`, hooks off. So is what one of them held, under another name.
 * - The entries of its other files in the real index are set to what it holds.
 *   The commit was made from a temporary index, so a hook that formats and
 *   stages changed only that one. No recorded file's entry is touched, and no
 *   version somebody staged meanwhile that is nowhere else: that one is named.
 *
 * @param before What HEAD was before the commit; undefined when there was none.
 * @param opts.own Repository paths n-dx meant to commit. A copy of an unsaved file
 *   among them is the build's work and stays; `KeepUnsavedChecks` names it.
 * @param opts.staged What was staged before the commit.
 * @param opts.made The commit n-dx made.
 */
async function settleOwnCommit(
  projectDir: string,
  before: string | undefined,
  recorded: Recorded,
  opts: { own: readonly string[]; staged: ReadonlyMap<string, DirtyEntry>; made: string | undefined },
): Promise<void> {
  const ignored = keepUnsavedStart(projectDir)?.ignored;
  const isTheirs = recordedPaths(recorded);
  await withScratchIndex(projectDir, async (scratch) => {
    const { env, noHooks } = scratch;
    // Before a first commit there was the empty tree, which git knows without storing it.
    const tree = before
      ?? (await execCheckedGit(projectDir, ["hash-object", "-t", "tree", "--stdin"], GIT_TIMEOUT)).stdout.trim();
    const holds = await pathsChangedFrom(projectDir, tree);
    const kept = (path: string): boolean => !isTheirs(path) && !(ignored && wasIgnored(ignored, path));
    const named = holds.filter((path) => !kept(path));
    const copies = await copiesAmong(projectDir, holds.filter(kept), new Set(opts.own));
    const swept = [...named, ...copies.keys()];
    if (swept.length > 0) {
      await execGitMutation(projectDir, ["read-tree", "HEAD"], GIT_TIMEOUT, env, { hooksPath: noHooks });
      await resetEntries(projectDir, swept, scratch, { tree, env });
      if (!await amendOwnCommit(projectDir, opts.made, env, noHooks)) return;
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
    const behind = [...(await readStaged(projectDir)).values()].filter(({ path }) => settled.has(path));
    if (behind.length === 0 || await busyIndex(projectDir, recorded)) return;
    const { root } = await readTreeFacts(projectDir);
    const only = await heldByIndexOnly(root, behind.filter(({ path, index }) => opts.staged.get(path)?.index !== index));
    sayLeftStaged(projectDir, only);
    try {
      await resetEntries(projectDir, behind.map(({ path }) => path).filter((path) => !only.has(path)), scratch);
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
  // Without the option a commit ends it, as `git commit` does for anybody.
  const operation = recorded?.length || keepUnsavedStart(projectDir) ? await operationName(projectDir) : null;
  if (operation) throw new Error(`git is in the middle of a ${operation}, and a commit now would become part of it`);
  if (!recorded?.length) {
    return commitAndSettle(projectDir, async () => {
      await execGitMutation(projectDir, args, timeout);
      keepUnsavedStart(projectDir)?.stagedOver.clear();
    }, []);
  }

  const paths = await stagedPathsExcept(projectDir, recorded);
  if (paths.length === 0) throw new Error("nothing is staged besides the files that were unsaved before the run");
  await commitAndSettle(projectDir, async () => {
    await withScratchIndex(projectDir, async (scratch) => {
      await copyFile(scratch.realIndex, scratch.index);
      await resetEntries(projectDir, recorded.map(({ path }) => path), scratch, { env: scratch.env });
      await execGitMutation(projectDir, args, timeout, scratch.env);
    });
    // The commit holds what n-dx staged over them.
    keepUnsavedStart(projectDir)?.stagedOver.clear();
  }, recorded, { own: paths });
}

/** The objects a file would be committed as; undefined when there is none, and empty when it cannot be read. */
async function objectsInFile(root: string, path: string, format: ObjectFormat): Promise<ReadonlySet<string> | undefined> {
  const absPath = join(root, path);
  const entry = await lstat(absPath).catch(() => undefined);
  if (!entry) return undefined;
  if (entry.isSymbolicLink()) return new Set([objectId(await readlink(absPath, { encoding: "buffer" }), format)]);
  if (!entry.isFile()) return new Set();
  return new Set(await objectsWhenCommitted(root, [path], format).then((objects) => objects.keys(), () => []));
}

/** The mode git gives a regular file; undefined for anything else. */
async function modeOfFile(absPath: string): Promise<string | undefined> {
  const entry = await lstat(absPath).catch(() => undefined);
  return entry?.isFile() ? (entry.mode & 0o100 ? "100755" : "100644") : undefined;
}

/**
 * Those of `staged` whose staged version is nowhere else: neither HEAD nor the
 * file holds it, as when somebody staged a file while the build was running
 * and went on editing it. A file that is staged as deleted is one when it is
 * there again with something else than HEAD holds. A permission counts as well.
 */
async function heldByIndexOnly(root: string, staged: readonly DirtyEntry[]): Promise<Set<string>> {
  const only = new Set<string>();
  // What `git add -N` marks has no content, and a conflict's versions are in commits.
  const changed = staged.filter((entry) => entry.unstaged && entry.index !== INTENT_TO_ADD && !isConflict(entry));
  if (changed.length === 0) return only;
  const format = await readObjectFormat(root);
  const committed = await readCommitEntries(root, getCurrentHead(root));
  for (const { path, index } of changed) {
    const [mode, object] = index.split(" ") as [string, string];
    const [headMode, inHead] = committed.get(path)?.split(" ") ?? [];
    const inFile = await objectsInFile(root, path, format);
    const isLost = /^0+$/.test(object)
      ? inFile !== undefined && !(inHead !== undefined && inFile.has(inHead))
      : object !== inHead && !inFile?.has(object) && object !== objectId(Buffer.alloc(0), format)
        || headMode !== undefined && mode !== headMode && mode !== await modeOfFile(join(root, path));
    if (isLost) only.add(path);
  }
  return only;
}

const isStaged = (entry: DirtyEntry): boolean => entry.staged || entry.index === INTENT_TO_ADD;

/**
 * Before n-dx stages what the run changed: remember the staged versions that
 * takes the place of and that are nowhere else, for {@link unstageOwnWork}.
 */
export async function rememberStaged(projectDir: string): Promise<void> {
  const start = keepUnsavedStart(projectDir);
  if (!start) return;
  const { root } = await readTreeFacts(projectDir);
  const staged = [...(await readStaged(projectDir)).values()].filter((entry) => !start.isPlanFile(entry.path));
  const only = await heldByIndexOnly(root, staged);
  for (const { path, index } of staged) if (only.has(path)) start.stagedOver.set(path, index);
}

/** Name files that n-dx leaves staged, each once. */
function sayLeftStaged(projectDir: string, paths: Iterable<string>): void {
  const start = keepUnsavedStart(projectDir);
  const untold = [...paths].filter((path) => !start?.leftStaged.has(path)).sort();
  if (untold.length === 0) return;
  for (const path of untold) start?.leftStaged.add(path);
  info(`\n${formatLeftStaged(untold)}`);
}

/** Put the versions of {@link rememberStaged} back, but not over one that somebody staged since. */
async function putStagedBack(root: string, staged: readonly DirtyEntry[], over: ReadonlyMap<string, string>): Promise<void> {
  if (over.size === 0) return;
  const newer = await heldByIndexOnly(root, staged.filter(({ path }) => over.has(path)));
  const lines = [...over].filter(([path]) => !newer.has(path)).map(([path, index]) => {
    const [mode, object] = index.split(" ");
    // Mode 0 takes the entry out: the file was staged as deleted.
    return `${mode === "000000" ? "0" : mode} ${object}\t${path}\0`;
  });
  if (lines.length === 0) return;
  await execGitMutation(root, ["update-index", "-z", "--index-info"], GIT_TIMEOUT, undefined, { input: lines.join("") });
}

/**
 * Unstage what the run staged and did not commit. At the start the index held
 * nothing but the recorded files besides what HEAD holds, so every other entry
 * goes back to HEAD's. The files stay as they are. A staged version that would
 * be lost stays, and is named: nobody can say who staged it. Of the plan's
 * files n-dx can: it stages them itself, and writes the task's status after.
 *
 * Nothing is unstaged in the middle of a merge or the like: the person's next
 * commit ends it with what is in the index ({@link busyIndex}).
 */
export async function unstageOwnWork(projectDir: string, recorded: readonly UnsavedFile[]): Promise<void> {
  const isTheirs = recordedPaths(recorded);
  const { root } = await readTreeFacts(projectDir);
  const start = keepUnsavedStart(projectDir);
  const all = [...(await readStaged(projectDir)).values()];
  const why = await busyIndex(projectDir, recorded, all);
  if (why) {
    if (all.length > 0) await sayIndexLeftAlone(projectDir, why, recorded, all);
    return;
  }
  let staged = all.filter((entry) => !isTheirs(entry.path));
  if (start?.stagedOver.size) {
    // A file that was unsaved at the start keeps what is staged of it now.
    await putStagedBack(root, staged, new Map([...start.stagedOver].filter(([path]) => !isTheirs(path))));
    start.stagedOver.clear();
    staged = [...(await readStaged(projectDir)).values()].filter((entry) => !isTheirs(entry.path));
  }
  if (staged.length === 0) return;
  const only = await heldByIndexOnly(root, staged.filter(({ path }) => !start?.isPlanFile(path)));
  const own = staged.map((entry) => entry.path).filter((path) => !only.has(path));
  await withScratchIndex(projectDir, (scratch) => resetEntries(projectDir, own, scratch));
  sayLeftStaged(projectDir, only);
}

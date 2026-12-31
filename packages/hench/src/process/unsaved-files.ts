/**
 * The files that were unsaved before a run (`--keep-unsaved`).
 *
 * A run with the option starts over a person's uncommitted files and must
 * leave them alone. Before the agent starts, each is recorded by what it holds:
 * a hash of the file, its mode or link target, and its index entry. That is
 * how the rest of the run tells a file nobody touched from one the run changed,
 * which `git status` alone cannot: both read ` M`. Only paths and hashes are
 * kept, never content.
 *
 * What counts as uncommitted work given the record is decided in one place,
 * `findUncommittedWork` (agent/lifecycle/uncommitted-work-gate.ts). This module
 * holds the reading, the comparing and the commits that leave them out.
 *
 * @module hench/process/unsaved-files
 */

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, readdir, readlink, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { UnsavedFile } from "../schema/index.js";
import { isHenchRuntimeArtifact, matchesProjectPath, repoRelativePrefix } from "../store/artifacts.js";
import { info } from "../types/output.js";
import { exec, execStdout, getCurrentHead } from "./exec.js";
import { execCheckedGit, execGitMutation } from "./git-mutation.js";
import { operationName } from "./git-operation.js";
import { isPidAlive } from "./run-liveness.js";
import { ABSENT, readTreeFacts, repairPathspecs, repoPathspec } from "./tree-files.js";

const GIT_TIMEOUT = 30_000;

/** Room for the path lists of a folder with very many files. */
export const LIST_BUFFER = 64 * 1024 * 1024;

/** Git could not list the folder, so nobody can say whether the person's files are as they were. */
export class UnsavedFilesUncheckedError extends Error {
  constructor(cause: unknown) {
    super(
      "The files that were unsaved before the build could not be checked, because git could not read this folder.",
      { cause },
    );
    this.name = "UnsavedFilesUncheckedError";
  }
}

/** Run a git command that prints NUL-separated records, and split them. */
async function readList(projectDir: string, args: string[]): Promise<string[]> {
  try {
    const { stdout } = await execCheckedGit(projectDir, args, GIT_TIMEOUT, undefined, { maxBuffer: LIST_BUFFER });
    return stdout.split("\0").filter(Boolean);
  } catch (err) {
    throw new UnsavedFilesUncheckedError(err);
  }
}

/** One path `git status` reports, renames shown as a deletion and a new file. */
export interface DirtyEntry {
  /** Repository-relative. */
  path: string;
  /** The index differs from HEAD. */
  staged: boolean;
  /** The file differs from the index, or git does not track it. */
  unstaged: boolean;
  /** Mode and object id the index holds; `""` when untracked. */
  index: string;
}

/** Split `count` space-separated fields off the front of `text`; the last element is the rest. */
function splitFields(text: string, count: number): string[] {
  const fields: string[] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    const next = text.indexOf(" ", at);
    fields.push(text.slice(at, next));
    at = next + 1;
  }
  return [...fields, text.slice(at)];
}

/**
 * Every dirty path, once, with its index entry, hench's runtime artifacts left out.
 * Throws when git cannot answer: "nothing is dirty" would be a guess.
 */
export async function listDirtyEntries(projectDir: string): Promise<DirtyEntry[]> {
  const lines = await readList(projectDir, ["status", "--porcelain=v2", "-z", "--untracked-files=all", "--no-renames"]);
  const prefix = await repoRelativePrefix(projectDir);
  const entries: DirtyEntry[] = [];
  const tracked = new Map<string, DirtyEntry>();
  for (const line of lines) {
    if (line.startsWith("? ")) {
      const path = line.slice(2);
      // A file removed from the index but still on disk is listed twice, first as a staged deletion.
      const deletion = tracked.get(path);
      if (deletion) deletion.unstaged = true;
      else entries.push({ path, staged: false, unstaged: true, index: "" });
    } else if (line.startsWith("1 ")) {
      // 1 XY sub mH mI mW hH hI path
      const [, xy, sub, , mode, , , object, path] = splitFields(line, 8);
      const entry: DirtyEntry = {
        path: path!,
        staged: xy![0] !== ".",
        unstaged: xy![1] !== ".",
        // A submodule's own state is all git says about its content.
        index: `${mode} ${object}${sub!.startsWith("S") ? ` ${sub}` : ""}`,
      };
      entries.push(entry);
      tracked.set(entry.path, entry);
    } else if (line.startsWith("u ")) {
      // u XY sub m1 m2 m3 mW h1 h2 h3 path
      const fields = splitFields(line, 10);
      entries.push({
        path: fields[10]!,
        staged: true,
        unstaged: true,
        index: [...fields.slice(3, 6), ...fields.slice(7, 10)].join(" "),
      });
    }
  }
  return entries.filter((entry) => !isHenchRuntimeArtifact(entry.path, prefix));
}

/**
 * What a file holds, in the form of `hashEntry` (tree-files.ts), read as a
 * stream so a very large file has a hash too. One that is there and cannot be
 * read is marked `unread:` with its size and time: it is not a missing one.
 */
async function hashFile(absPath: string, trackMode: boolean): Promise<string> {
  const isMissing = (err: unknown): boolean =>
    ["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "");
  let entry;
  try {
    entry = await lstat(absPath);
  } catch (err) {
    return isMissing(err) ? ABSENT : "unread:";
  }
  try {
    const hash = createHash("sha256");
    if (entry.isSymbolicLink()) {
      // The target's bytes, as git stores them.
      return `link:${hash.update(await readlink(absPath, { encoding: "buffer" })).digest("hex")}`;
    }
    for await (const chunk of createReadStream(absPath)) hash.update(chunk as Buffer);
    return `${hash.digest("hex")}${trackMode && (entry.mode & 0o100) !== 0 ? "+x" : ""}`;
  } catch (err) {
    return isMissing(err) ? ABSENT : `unread:${entry.size}:${entry.mtimeMs}`;
  }
}

/**
 * {@link hashFile}, and for a repository inside this one (a submodule, or an
 * untracked folder git lists as a single path) its HEAD, its index and every
 * file git does not ignore in it.
 *
 * Not `git status` there: that runs programs the inner repository's own config
 * names, and the agent can write that config. `ls-files` with the file system
 * monitor off runs none.
 */
async function hashUnsaved(absPath: string, trackMode: boolean): Promise<string> {
  const isDirectory = await lstat(absPath).then((entry) => entry.isDirectory(), () => false);
  if (!isDirectory) return hashFile(absPath, trackMode);
  const inner = await readTreeFacts(absPath, GIT_TIMEOUT);
  // A prefix means git answered for the repository around it. In a plain folder
  // the recorded file is gone; git lists what the folder holds on its own.
  if (!inner.inRepository || (await repoRelativePrefix(absPath)) !== "") return ABSENT;

  const listed = await exec(
    "git",
    ["-c", "core.fsmonitor=false", "ls-files", "-z", "--stage", "--others", "--exclude-standard"],
    { cwd: absPath, timeout: GIT_TIMEOUT, maxBuffer: LIST_BUFFER },
  );
  if (!listed.launched || listed.exitCode !== 0) {
    throw new UnsavedFilesUncheckedError(listed.error ?? new Error(`git could not list the files in ${absPath}`));
  }
  const hash = createHash("sha256").update(`${getCurrentHead(absPath) ?? ""}\0`);
  for (const line of listed.stdout.split("\0").filter(Boolean)) {
    const path = line.replace(/^\d{6} [0-9a-f]+ \d\t/, "");
    hash.update(`${line}\0${await hashUnsaved(join(absPath, path), inner.trackMode)}\0`);
  }
  return `repo:${hash.digest("hex")}`;
}

/**
 * Record every unsaved file. Taken before the run's first write, so nothing of
 * the run's own is in it. Empty outside a repository, where no commit follows.
 */
export async function recordUnsavedFiles(projectDir: string): Promise<UnsavedFile[]> {
  const { root, trackMode, inRepository } = await readTreeFacts(projectDir, GIT_TIMEOUT);
  if (!inRepository) return [];
  const recorded: UnsavedFile[] = [];
  for (const { path, index } of await listDirtyEntries(projectDir)) {
    recorded.push({ path, file: await hashUnsaved(join(root, path), trackMode), index });
  }
  return recorded;
}

/**
 * `recorded` with the `touched` paths as they are now, for the task after one
 * that already told them. One that is no longer unsaved is dropped; every
 * other file keeps its record.
 */
export async function rerecordUnsavedFiles(
  projectDir: string,
  recorded: readonly UnsavedFile[],
  touched: readonly string[],
): Promise<UnsavedFile[]> {
  const told = new Set(touched);
  const now = (await recordUnsavedFiles(projectDir)).filter((file) => told.has(file.path));
  const theirs = new Set(recorded.map((file) => file.path));
  return [...recorded.filter((file) => !told.has(file.path)), ...now.filter((file) => theirs.has(file.path))];
}

/**
 * The recorded files that are no longer as they were: other bytes, mode, link
 * target or index entry. One `git status` no longer lists is among them, since
 * it was deleted, committed or put back to what git has.
 */
export async function changedUnsavedFiles(
  projectDir: string,
  recorded: readonly UnsavedFile[],
  entries?: readonly DirtyEntry[],
): Promise<string[]> {
  if (recorded.length === 0) return [];
  const now = new Map((entries ?? await listDirtyEntries(projectDir)).map((entry) => [entry.path, entry]));
  const { root, trackMode } = await readTreeFacts(projectDir, GIT_TIMEOUT);
  const changed: string[] = [];
  for (const { path, file, index } of recorded) {
    const entry = now.get(path);
    if (!entry || entry.index !== index || (await hashUnsaved(join(root, path), trackMode)) !== file) changed.push(path);
  }
  return changed;
}

/**
 * Recorded paths any commit since `startHead` contains, even one a later
 * commit took out again.
 */
export async function committedUnsavedFiles(
  projectDir: string,
  startHead: string | undefined,
  recorded: ReadonlyArray<Pick<UnsavedFile, "path">>,
): Promise<string[]> {
  const head = getCurrentHead(projectDir);
  if (recorded.length === 0 || !head || head === startHead) return [];
  const committed = new Set(await readList(
    projectDir,
    ["log", "--format=", "--name-only", "-z", "--no-renames", startHead ? `${startHead}..HEAD` : "HEAD"],
  ));
  return recorded.map((f) => f.path).filter((path) => committed.has(path));
}

/** Staged repository-relative paths, less the recorded ones. */
export async function stagedPathsExcept(
  projectDir: string,
  recorded: readonly UnsavedFile[],
): Promise<string[]> {
  const theirs = new Set(recorded.map((f) => f.path));
  return (await readList(projectDir, ["diff", "--cached", "--name-only", "-z", "--no-renames"]))
    .filter((path) => !theirs.has(path));
}

const SCRATCH_PREFIX = "hench-commit-";

/** What {@link withScratchIndex} hands its caller. */
interface ScratchIndex {
  /** Path of the temporary index; not created yet. */
  index: string;
  realIndex: string;
  /** Environment in which git uses the temporary index. */
  env: NodeJS.ProcessEnv;
  /** An empty hooks directory. */
  noHooks: string;
  /** Where to write a pathspec list. */
  listFile: string;
}

/**
 * Run `use` with a scratch directory beside the real index, removed afterwards.
 * There, and not in the temp directory, because a confined commit hook may
 * write there. Its name holds this process's id, so what a stopped process
 * left can be told from what a running one uses, and is removed here.
 */
async function withScratchIndex(projectDir: string, use: (scratch: ScratchIndex) => Promise<void>): Promise<void> {
  const indexPath = (await execStdout("git", ["rev-parse", "--git-path", "index"], { cwd: projectDir, timeout: GIT_TIMEOUT })).trim();
  if (!indexPath) throw new Error("git could not say where its index is");
  const realIndex = resolve(projectDir, indexPath);
  const gitDir = dirname(realIndex);
  const removal = { recursive: true, force: true, maxRetries: 3, retryDelay: 50 };
  for (const name of await readdir(gitDir)) {
    const pid = name.startsWith(SCRATCH_PREFIX) && /^(\d+)-/.exec(name.slice(SCRATCH_PREFIX.length))?.[1];
    if (pid && !isPidAlive(Number(pid))) await rm(join(gitDir, name), removal);
  }
  const dir = await mkdtemp(join(gitDir, `${SCRATCH_PREFIX}${process.pid}-`));
  try {
    const index = join(dir, "index");
    const noHooks = join(dir, "no-hooks");
    await mkdir(noHooks);
    await use({ index, realIndex, env: { ...process.env, GIT_INDEX_FILE: index }, noHooks, listFile: join(dir, "paths") });
  } finally {
    await rm(dir, removal);
  }
}

/**
 * Set the index entries of `paths` to what `tree` holds (default: HEAD). The
 * paths go through a file: a long list would pass the command-line limit.
 */
async function resetEntries(
  projectDir: string,
  paths: readonly string[],
  scratch: Pick<ScratchIndex, "listFile" | "noHooks">,
  opts: { tree?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<void> {
  await writeFile(scratch.listFile, paths.map((path) => `${repoPathspec(path)}\0`).join(""));
  await execGitMutation(
    projectDir,
    ["reset", "-q", `--pathspec-from-file=${scratch.listFile}`, "--pathspec-file-nul", ...(opts.tree ? [opts.tree] : [])],
    GIT_TIMEOUT,
    opts.env,
    { hooksPath: scratch.noHooks },
  );
}

/**
 * Put right what a hook did to a commit n-dx just made. Called after each one.
 *
 * - A recorded file it holds (a hook ran `git add -u`) is taken out at once:
 *   the same commit again, with the file as it was in `before`, hooks off.
 * - The entries of its other files in the real index are set to what it holds.
 *   The commit was made from a temporary index, so a hook that formats and
 *   stages changed only that one. No recorded file's entry is touched.
 *
 * @param before What HEAD was before the commit; undefined when there was none.
 */
export async function settleOwnCommit(
  projectDir: string,
  before: string | undefined,
  recorded: ReadonlyArray<Pick<UnsavedFile, "path">>,
): Promise<void> {
  if (recorded.length === 0 || getCurrentHead(projectDir) === before) return;
  const theirs = new Set(recorded.map((f) => f.path));
  await withScratchIndex(projectDir, async (scratch) => {
    const { env, noHooks } = scratch;
    // Before a first commit there was the empty tree, which git knows without storing it.
    const tree = before
      ?? (await execCheckedGit(projectDir, ["hash-object", "-t", "tree", "--stdin"], GIT_TIMEOUT)).stdout.trim();
    const holds = await readList(projectDir, ["diff", "--name-only", "-z", "--no-renames", tree, "HEAD"]);
    const swept = holds.filter((path) => theirs.has(path));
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
      info(`⚠ A commit hook added files to n-dx's commit; n-dx took ${swept.length} file(s) that were unsaved before the build out of it.`);
    }

    const own = new Set(holds.filter((path) => !theirs.has(path)));
    const behind = (await stagedPathsExcept(projectDir, [])).filter((path) => own.has(path));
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
  if (!recorded?.length) return execGitMutation(projectDir, args, GIT_TIMEOUT);

  const paths = await stagedPathsExcept(projectDir, recorded);
  if (paths.length === 0) throw new Error("nothing is staged besides the files that were unsaved before the run");
  // A commit now would conclude the operation without the recorded paths' side of it.
  const operation = await operationName(projectDir);
  if (operation) {
    throw new Error(`git is in the middle of a ${operation}, and a commit now would leave out the files that were unsaved before the run`);
  }
  const before = getCurrentHead(projectDir);
  await withScratchIndex(projectDir, async (scratch) => {
    await copyFile(scratch.realIndex, scratch.index);
    await resetEntries(projectDir, recorded.map(({ path }) => path), scratch, { env: scratch.env });
    await execGitMutation(projectDir, args, GIT_TIMEOUT, scratch.env);
  });
  await settleOwnCommit(projectDir, before, recorded);
}

/**
 * The dirty files under `projectPaths` (project-relative files or directories)
 * that the run may stage and commit, project-relative, with the pathspecs that
 * do it. The record is what a wholesale `git add <directory>` cannot respect.
 */
export async function dirtyPathsExcept(
  projectDir: string,
  projectPaths: readonly string[],
  recorded: readonly UnsavedFile[],
): Promise<{ paths: string[]; add: string[]; commit: string[] }> {
  const prefix = await repoRelativePrefix(projectDir);
  const theirs = new Set(recorded.map((f) => f.path));
  const patterns = projectPaths.flatMap((path) => [path, `${path.replace(/\/$/, "")}/`]);
  const own = (await listDirtyEntries(projectDir))
    .map((entry) => entry.path)
    .filter((path) => !theirs.has(path) && matchesProjectPath(path, patterns, prefix));
  return { paths: own.map((path) => path.slice(prefix.length)), ...(await repairPathspecs(projectDir, own)) };
}

/**
 * Recorded files that are not as they were. The words blame nobody: n-dx
 * cannot know who changed them. `own` is the run's own work this leaves
 * uncommitted, named without commands.
 */
export function formatUnsavedFilesTouched(
  changed: readonly string[],
  committed: readonly string[],
  own: readonly string[] = [],
): string {
  const list = (paths: readonly string[]): string => paths.map((path) => `  ${path}`).join("\n");
  const parts: string[] = [];
  if (committed.length > 0) {
    parts.push(
      "⚠ These files were unsaved before the build and were committed while it was running:\n" +
        `${list(committed)}\nThe commit was left as it is.`,
    );
  }
  if (changed.length > 0) {
    parts.push(
      "⚠ These files were unsaved before the build and are not as they were. They changed while it was running:\n" +
        `${list(changed)}\nn-dx did not commit them and did not put them back.`,
    );
  }
  if (own.length > 0) {
    parts.push(`The build's own work is not committed. It is still in the folder:\n${list(own)}`);
  }
  return parts.join("\n");
}

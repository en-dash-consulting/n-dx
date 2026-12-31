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
import { copyFile, lstat, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { UnsavedFile } from "../schema/index.js";
import { isHenchRuntimeArtifact, matchesProjectPath, repoRelativePrefix } from "../store/artifacts.js";
import { exec, execStdout, getCurrentHead } from "./exec.js";
import { execCheckedGit, execGitMutation } from "./git-mutation.js";
import { hashEntry, readTreeFacts, repairPathspecs, repoPathspec } from "./tree-files.js";

const GIT_TIMEOUT = 30_000;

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
  const { stdout } = await execCheckedGit(
    projectDir,
    ["status", "--porcelain=v2", "-z", "--untracked-files=all", "--no-renames"],
    GIT_TIMEOUT,
  );
  const prefix = await repoRelativePrefix(projectDir);
  const entries: DirtyEntry[] = [];
  const tracked = new Map<string, DirtyEntry>();
  for (const line of stdout.split("\0")) {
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
 * {@link hashEntry}, and for a repository inside this one (a submodule, or an
 * untracked folder git lists as a single path) its HEAD, its index and every
 * file git does not ignore in it.
 *
 * Not `git status` there: that runs programs the inner repository's own config
 * names, and the agent can write that config. `ls-files` with the file system
 * monitor off runs none.
 */
async function hashUnsaved(absPath: string, trackMode: boolean): Promise<string> {
  const isDirectory = await lstat(absPath).then((entry) => entry.isDirectory(), () => false);
  if (!isDirectory) return hashEntry(absPath, trackMode);
  const inner = await readTreeFacts(absPath, GIT_TIMEOUT);
  // A prefix means git answered for the repository around it.
  if (!inner.inRepository || (await repoRelativePrefix(absPath)) !== "") return hashEntry(absPath, trackMode);

  const listed = await exec(
    "git",
    ["-c", "core.fsmonitor=false", "ls-files", "-z", "--stage", "--others", "--exclude-standard"],
    { cwd: absPath, timeout: GIT_TIMEOUT, maxBuffer: 64 * 1024 * 1024 },
  );
  if (!listed.launched || listed.exitCode !== 0) {
    throw listed.error ?? new Error(`git could not list the files in ${absPath}`);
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
  recorded: readonly UnsavedFile[],
): Promise<string[]> {
  const head = getCurrentHead(projectDir);
  if (recorded.length === 0 || !head || head === startHead) return [];
  const { stdout } = await execCheckedGit(
    projectDir,
    ["log", "--format=", "--name-only", "-z", "--no-renames", startHead ? `${startHead}..HEAD` : "HEAD"],
    GIT_TIMEOUT,
  );
  const committed = new Set(stdout.split("\0"));
  return recorded.map((f) => f.path).filter((path) => committed.has(path));
}

/** Staged repository-relative paths, less the recorded ones. */
export async function stagedPathsExcept(
  projectDir: string,
  recorded: readonly UnsavedFile[],
): Promise<string[]> {
  const { stdout } = await execCheckedGit(
    projectDir,
    ["diff", "--cached", "--name-only", "-z", "--no-renames"],
    GIT_TIMEOUT,
  );
  const theirs = new Set(recorded.map((f) => f.path));
  return stdout.split("\0").filter((path) => path !== "" && !theirs.has(path));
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
  for (const ref of ["MERGE_HEAD", "CHERRY_PICK_HEAD"]) {
    const found = await execStdout("git", ["rev-parse", "-q", "--verify", ref], { cwd: projectDir, timeout: GIT_TIMEOUT });
    if (found.trim()) throw new Error(`cannot leave the files that were unsaved before the run out of a commit while ${ref} is set`);
  }
  const indexPath = (await execStdout("git", ["rev-parse", "--git-path", "index"], { cwd: projectDir, timeout: GIT_TIMEOUT })).trim();
  if (!indexPath) throw new Error("git could not say where its index is");
  const realIndex = resolve(projectDir, indexPath);
  // Beside the real index: a confined commit hook may write there, not in the temp directory.
  const scratch = await mkdtemp(join(dirname(realIndex), "hench-commit-"));
  try {
    const index = join(scratch, "index");
    await copyFile(realIndex, index);
    const env = { ...process.env, GIT_INDEX_FILE: index };
    // A file, not arguments: a long list would pass the command-line limit.
    const list = join(scratch, "paths");
    await writeFile(list, recorded.map(({ path }) => `${repoPathspec(path)}\0`).join(""));
    await execGitMutation(projectDir, ["reset", "-q", `--pathspec-from-file=${list}`, "--pathspec-file-nul"], GIT_TIMEOUT, env);
    await execGitMutation(projectDir, args, GIT_TIMEOUT, env);
  } finally {
    await rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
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

/** Refused at the end of a run: recorded files that are not as they were. */
export function formatUnsavedFilesTouched(changed: readonly string[], committed: readonly string[]): string {
  const list = (paths: readonly string[]): string => paths.map((path) => `  ${path}`).join("\n");
  const parts: string[] = [];
  if (committed.length > 0) {
    parts.push(
      `⚠ This run committed ${committed.length} file(s) that were unsaved before the run and are not its own:\n` +
        `${list(committed)}\nThe commit was left as it is.`,
    );
  }
  if (changed.length > 0) {
    parts.push(
      `⚠ This run did not leave ${changed.length} file(s) that were unsaved before the run as they were:\n` +
        `${list(changed)}\nn-dx did not commit them and did not put them back.`,
    );
  }
  return parts.join("\n");
}

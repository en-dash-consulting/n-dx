/**
 * A temporary git index beside the real one, for a `--keep-unsaved` run: it
 * commits, and looks at files git was told not to look at, without touching
 * the index the person left.
 *
 * @module hench/process/scratch-index
 */

import { copyFile, lstat, mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { execStdout } from "./exec.js";
import { execGitMutation } from "./git-mutation.js";
import { isPidAlive } from "./run-liveness.js";
import { repoPathspec } from "./tree-files.js";

const GIT_TIMEOUT = 30_000;
const SCRATCH_PREFIX = "hench-commit-";
const REMOVAL = { recursive: true, force: true, maxRetries: 3, retryDelay: 50 };

/** What {@link withScratchIndex} hands its caller. */
export interface ScratchIndex {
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

/** The real index of this worktree, absolute. */
export async function realIndexPath(projectDir: string): Promise<string> {
  const indexPath = (await execStdout("git", ["rev-parse", "--git-path", "index"], { cwd: projectDir, timeout: GIT_TIMEOUT })).trim();
  if (!indexPath) throw new Error("git could not say where its index is");
  return resolve(projectDir, indexPath);
}

/**
 * Copy an index with its time: git looks into a file again that is as new as
 * its index, and in a copy that is newer it would take an edit for no change.
 */
export async function copyIndex(from: string, to: string): Promise<void> {
  const { atime, mtime } = await stat(from);
  await copyFile(from, to);
  await utimes(to, atime, mtime);
}

/** Whether two paths are names of one file. */
async function isOneFile(a: string, b: string): Promise<boolean> {
  const [one, other] = await Promise.all([a, b].map((path) => lstat(path, { bigint: true }).catch(() => undefined)));
  return one !== undefined && other !== undefined && one.dev === other.dev && one.ino === other.ino;
}

async function clearLeftoversIn(gitDir: string): Promise<void> {
  for (const name of await readdir(gitDir)) {
    const pid = name.startsWith(SCRATCH_PREFIX) && /^(\d+)-/.exec(name.slice(SCRATCH_PREFIX.length))?.[1];
    if (!pid || isPidAlive(Number(pid))) continue;
    // Stopped while it swapped the index (folder-walk.ts), whose lock is a link to the scratch index. One of git's never is.
    const lock = join(gitDir, "index.lock");
    if (await isOneFile(join(gitDir, name, "index"), lock)) await rm(lock, { force: true });
    await rm(join(gitDir, name), REMOVAL);
  }
}

/** Remove the scratch directories stopped processes left. Those of running ones stay. */
export async function clearScratchLeftovers(projectDir: string): Promise<void> {
  await clearLeftoversIn(dirname(await realIndexPath(projectDir)));
}

/**
 * Run `use` with a scratch directory beside the real index, removed afterwards.
 * There, and not in the temp directory, because a confined commit hook may
 * write there. Its name holds this process's id, so what a stopped process
 * left can be told from what a running one uses, and is removed here.
 */
export async function withScratchIndex<T>(projectDir: string, use: (scratch: ScratchIndex) => Promise<T>): Promise<T> {
  const realIndex = await realIndexPath(projectDir);
  const gitDir = dirname(realIndex);
  await clearLeftoversIn(gitDir);
  const dir = await mkdtemp(join(gitDir, `${SCRATCH_PREFIX}${process.pid}-`));
  try {
    const index = join(dir, "index");
    const noHooks = join(dir, "no-hooks");
    await mkdir(noHooks);
    return await use({ index, realIndex, env: { ...process.env, GIT_INDEX_FILE: index }, noHooks, listFile: join(dir, "paths") });
  } finally {
    await rm(dir, REMOVAL);
  }
}

/**
 * Set the index entries of `paths` to what `tree` holds (default: HEAD). The
 * paths go through a file: a long list would pass the command-line limit. No
 * paths is nothing to do; git would read an empty list as every path.
 */
export async function resetEntries(
  projectDir: string,
  paths: readonly string[],
  scratch: Pick<ScratchIndex, "listFile" | "noHooks">,
  opts: { tree?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<void> {
  if (paths.length === 0) return;
  await writeFile(scratch.listFile, paths.map((path) => `${repoPathspec(path)}\0`).join(""));
  await execGitMutation(
    projectDir,
    ["reset", "-q", `--pathspec-from-file=${scratch.listFile}`, "--pathspec-file-nul", ...(opts.tree ? [opts.tree] : [])],
    GIT_TIMEOUT,
    opts.env,
    { hooksPath: scratch.noHooks },
  );
}

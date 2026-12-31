/**
 * Working-tree files as git sees them: hashed the way git stores them, and
 * named by pathspecs that mean the same file from any directory.
 *
 * Paths are repository-relative throughout, as `git status` prints them.
 *
 * @module hench/process/tree-files
 */

import { createHash } from "node:crypto";
import { lstat, readFile, readlink } from "node:fs/promises";
import { join } from "node:path";
import { execStdout } from "./exec.js";

const GIT_TIMEOUT = 30_000;

/** Sentinel hash for a path that is listed as dirty but unreadable (deleted). */
export const ABSENT = "<absent>";

/** Where a repository's files are read from, and whether git tracks their execute bit. */
export async function readTreeFacts(
  projectDir: string,
  timeout = GIT_TIMEOUT,
): Promise<{ root: string; trackMode: boolean; inRepository: boolean }> {
  const [top, fileMode] = await Promise.all([
    execStdout("git", ["rev-parse", "--show-toplevel"], { cwd: projectDir, timeout }),
    // Unset reads as true, git's default; only an explicit false turns it off.
    execStdout("git", ["config", "--bool", "core.fileMode"], { cwd: projectDir, timeout }).catch(() => ""),
  ]);
  const root = top.trim();
  return { root: root || projectDir, trackMode: fileMode.trim() !== "false", inRepository: root !== "" };
}

/** A repository-relative path as a pathspec git reads from the root, as itself, from any cwd. */
export function repoPathspec(path: string): string {
  return `:(top,literal)${path}`;
}

/**
 * The pathspecs that can stage and commit repository-relative `paths`.
 *
 * - `add`: paths on disk or in the index. A removed file git still tracks
 *   stays, so its deletion is staged.
 * - `commit`: those, plus paths only in `HEAD` (a deletion already staged).
 *
 * A path in none of them (an untracked file that was created and removed
 * again) has nothing to stage or commit, and git refuses a pathspec that
 * matches nothing, failing the whole command; it is left out of both.
 */
export async function repairPathspecs(
  projectDir: string,
  paths: readonly string[],
  timeout = GIT_TIMEOUT,
): Promise<{ add: string[]; commit: string[] }> {
  if (paths.length === 0) return { add: [], commit: [] };
  const root = (await execStdout("git", ["rev-parse", "--show-toplevel"], { cwd: projectDir, timeout })).trim() || projectDir;
  const add: string[] = [];
  const commit: string[] = [];
  for (const path of paths) {
    const spec = repoPathspec(path);
    if ((await hashEntry(join(root, path), false)) !== ABSENT) {
      add.push(spec);
      commit.push(spec);
      continue;
    }
    const indexed = await execStdout("git", ["ls-files", "--", spec], { cwd: projectDir, timeout });
    if (indexed.trim()) {
      add.push(spec);
      commit.push(spec);
      continue;
    }
    const inHead = await execStdout("git", ["ls-tree", "-r", "--name-only", "--full-tree", "HEAD", "--", path], { cwd: projectDir, timeout })
      .then((out) => out.trim() !== "", () => false);
    if (inHead) commit.push(spec);
  }
  return { add, commit };
}

/**
 * A working-tree entry as git stores it: a symlink by its target text, never
 * followed (so a link whose target does not exist is still there), and a file
 * by its bytes, plus `+x` when `trackMode` is set and the owner's execute bit,
 * the one git records, is on.
 */
export async function hashEntry(absPath: string, trackMode: boolean): Promise<string> {
  try {
    const entry = await lstat(absPath);
    if (entry.isSymbolicLink()) {
      // The target's bytes, as git stores them: decoded, distinct invalid UTF-8 would collide.
      return `link:${createHash("sha256").update(await readlink(absPath, { encoding: "buffer" })).digest("hex")}`;
    }
    const hash = createHash("sha256").update(await readFile(absPath)).digest("hex");
    return trackMode && (entry.mode & 0o100) !== 0 ? `${hash}+x` : hash;
  } catch {
    return ABSENT;
  }
}

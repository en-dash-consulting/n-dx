/**
 * Copies of working-tree files taken before a session edits them, the restore
 * that puts them back (the quick review's undo of a fix that failed), and the
 * diff from them to the tree now (what the check of that fix is shown).
 *
 * Not `git checkout` or `git clean`: the task's own work may not be committed
 * yet, and the index is the executor's. Every dirty file is copied as it is
 * on disk before the session; a file that was clean then is read back from
 * the commit HEAD was at, through a temporary index, so the real one is never
 * written. A copy is the entry as git sees it: a file's bytes and mode, a
 * symlink's target, or no entry.
 *
 * @module hench/agent/analysis/file-copies
 */

import { chmod, lstat, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { exec, execStdout } from "../../process/exec.js";
import type { DirtySnapshot } from "./review-repairs.js";

const GIT_TIMEOUT = 30_000;
/** A longer diff of one file fails rather than arriving cut. */
const DIFF_MAX_BUFFER = 64 * 1024 * 1024;

/** One working-tree entry as it was. */
export type FileCopy =
  | { kind: "file"; bytes: Buffer; mode: number }
  | { kind: "link"; target: Buffer }
  | { kind: "absent" };

/** Copies of the dirty files, and the commit clean files are read back from. */
export interface FileCopies {
  /** Repository root the repository-relative paths are under. */
  root: string;
  /** HEAD when the copies were taken; undefined on an unborn branch. */
  head?: string;
  files: Map<string, FileCopy>;
}

async function readEntry(absPath: string): Promise<FileCopy> {
  let entry;
  try {
    entry = await lstat(absPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { kind: "absent" };
    throw err;
  }
  if (entry.isSymbolicLink()) return { kind: "link", target: await readlink(absPath, { encoding: "buffer" }) };
  return { kind: "file", bytes: await readFile(absPath), mode: entry.mode & 0o7777 };
}

/** Copy every path in `snapshot` (the dirty files) as it is now. */
export async function copyDirtyFiles(projectDir: string, snapshot: DirtySnapshot): Promise<FileCopies> {
  const [top, head] = await Promise.all([
    execStdout("git", ["rev-parse", "--show-toplevel"], { cwd: projectDir, timeout: GIT_TIMEOUT }),
    execStdout("git", ["rev-parse", "--verify", "-q", "HEAD"], { cwd: projectDir, timeout: GIT_TIMEOUT }),
  ]);
  const root = top.trim() || projectDir;
  const files = new Map<string, FileCopy>();
  for (const path of snapshot.keys()) files.set(path, await readEntry(join(root, path)));
  return { root, head: head.trim() || undefined, files };
}

async function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const result = await exec("git", args, { cwd, timeout: GIT_TIMEOUT, ...(env ? { env } : {}) });
  if (!result.launched || result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim() || result.error?.message || `exit ${result.exitCode}`}`);
  }
  return result.stdout;
}

/**
 * The paths clean when the copies were taken, as HEAD then held them: written
 * by git into a scratch folder from a temporary index, so filters and modes
 * apply as in a checkout. Hooks are off: nothing here is a commit.
 */
async function copiesFromHead(copies: FileCopies, paths: string[]): Promise<Map<string, FileCopy>> {
  const out = new Map<string, FileCopy>();
  if (paths.length === 0) return out;
  if (!copies.head) {
    for (const path of paths) out.set(path, { kind: "absent" });
    return out;
  }
  const listed = await git(copies.root, ["ls-tree", "-z", "--full-tree", copies.head, "--", ...paths.map((p) => `:(top,literal)${p}`)]);
  const inHead = new Map<string, string>();
  for (const line of listed.split("\0").filter(Boolean)) {
    const tab = line.indexOf("\t");
    inHead.set(line.slice(tab + 1), line.slice(0, tab).split(" ")[0]!);
  }
  const wanted = paths.filter((path) => inHead.has(path));
  for (const path of paths) if (!inHead.has(path)) out.set(path, { kind: "absent" });
  const gitlink = wanted.find((path) => inHead.get(path) === "160000");
  if (gitlink) throw new Error(`${gitlink} is a submodule, which cannot be put back`);
  if (wanted.length === 0) return out;

  const scratch = await mkdtemp(join(tmpdir(), "hench-file-copies-"));
  try {
    const hooks = join(scratch, "hooks");
    const tree = join(scratch, "tree");
    await mkdir(hooks);
    const env = { ...process.env, GIT_INDEX_FILE: join(scratch, "index") };
    const noHooks = ["-c", `core.hooksPath=${hooks}`];
    await git(copies.root, [...noHooks, "read-tree", copies.head], env);
    await git(copies.root, [...noHooks, "checkout-index", "-f", `--prefix=${tree}/`, "--", ...wanted], env);
    for (const path of wanted) out.set(path, await readEntry(join(tree, path)));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  return out;
}

/**
 * Put `paths` back as they were when `copies` were taken: a dirty one from
 * its copy, a clean one from that HEAD. A file created since is removed; one
 * removed since comes back. The index is not touched.
 */
export async function restoreFiles(copies: FileCopies, paths: readonly string[]): Promise<void> {
  const fromHead = await copiesFromHead(copies, paths.filter((path) => !copies.files.has(path)));
  for (const path of paths) {
    const abs = join(copies.root, path);
    await rm(abs, { force: true });
    await writeEntry(abs, copies.files.get(path) ?? fromHead.get(path)!);
  }
}

/** Write one entry where nothing is; an absent one writes nothing. */
async function writeEntry(abs: string, copy: FileCopy): Promise<void> {
  if (copy.kind === "absent") return;
  await mkdir(dirname(abs), { recursive: true });
  if (copy.kind === "link") {
    await symlink(copy.target, abs);
  } else {
    await writeFile(abs, copy.bytes, { mode: copy.mode });
    await chmod(abs, copy.mode);
  }
}

/**
 * Each path's diff from its copy to the tree now, as `git diff` prints it with
 * `diffArgs`. A path that ended as it was is left out. Each is compared on its
 * own in a scratch folder, so the text and its name cannot be mismatched, and
 * neither the index nor what is committed plays a part.
 *
 * @throws when a file cannot be read or git fails.
 */
export async function diffSinceCopies(
  copies: FileCopies,
  paths: readonly string[],
  diffArgs: readonly string[],
): Promise<Array<{ path: string; text: string }>> {
  const fromHead = await copiesFromHead(copies, paths.filter((path) => !copies.files.has(path)));
  const out: Array<{ path: string; text: string }> = [];
  const scratch = await mkdtemp(join(tmpdir(), "hench-file-diff-"));
  try {
    for (const [index, path] of paths.entries()) {
      const pair = join(scratch, String(index));
      await mkdir(join(pair, "a"), { recursive: true });
      await mkdir(join(pair, "b"));
      await writeEntry(join(pair, "a", path), copies.files.get(path) ?? fromHead.get(path)!);
      await writeEntry(join(pair, "b", path), await readEntry(join(copies.root, path)));
      // The folders are named a and b, so they are the prefixes. Exit code 1 means "they differ".
      const args = ["-c", "core.quotePath=false", "diff", ...diffArgs, "--no-index", "--src-prefix=", "--dst-prefix=", "--", "a", "b"];
      const result = await exec("git", args, { cwd: pair, timeout: GIT_TIMEOUT, maxBuffer: DIFF_MAX_BUFFER });
      if (!result.launched || (result.exitCode !== 0 && result.exitCode !== 1)) {
        throw new Error(`git diff of ${path} failed: ${result.stderr.trim() || result.error?.message || `exit ${result.exitCode}`}`);
      }
      if (result.stdout) out.push({ path, text: result.stdout });
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  return out;
}

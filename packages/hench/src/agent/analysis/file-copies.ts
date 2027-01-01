/**
 * Copies of working-tree files taken before a session edits them, the restore
 * that puts them back (the quick review's undo of a fix that failed), and the
 * diff from them to the tree now (what the check of that fix is shown).
 *
 * Not `git checkout` or `git clean`: the task's own work may not be committed
 * yet, and the index may hold what somebody else staged. Every dirty file is
 * copied as it is on disk before the session; a file that was clean then is
 * read back from the commit HEAD was at, through a temporary index. A copy is
 * the entry as git sees it: a file's bytes and mode, a symlink's target, or no
 * entry. The real index is written only by {@link restoreIndex}, and only at
 * the paths it is given.
 *
 * @module hench/agent/analysis/file-copies
 */

import { createHash } from "node:crypto";
import { chmod, copyFile, lstat,mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { exec } from "../../process/exec.js";
import { GIT_MAX_BUFFER, readGit, readHead } from "./review-repairs.js";
import type { DirtySnapshot } from "./review-repairs.js";

const GIT_TIMEOUT = 30_000;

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

/** A missing file reads as absent. So does a folder in a file's place when `folderIsAbsent`; otherwise it throws. */
async function readEntry(absPath: string, folderIsAbsent = false): Promise<FileCopy> {
  let entry;
  try {
    entry = await lstat(absPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    // ENOTDIR: a file stands where one of the path's folders was.
    if (code === "ENOENT" || code === "ENOTDIR") return { kind: "absent" };
    throw err;
  }
  if (folderIsAbsent && entry.isDirectory()) return { kind: "absent" };
  if (entry.isSymbolicLink()) return { kind: "link", target: await readlink(absPath, { encoding: "buffer" }) };
  return { kind: "file", bytes: await readFile(absPath), mode: entry.mode & 0o7777 };
}

/** Copy every path in `snapshot` (the dirty files) as it is now. Throws when git cannot name the root or HEAD. */
export async function copyDirtyFiles(projectDir: string, snapshot: DirtySnapshot): Promise<FileCopies> {
  const [top, head] = await Promise.all([
    readGit(projectDir, ["rev-parse", "--show-toplevel"]),
    readHead(projectDir),
  ]);
  const root = top.trim();
  const files = new Map<string, FileCopy>();
  for (const path of snapshot.keys()) files.set(path, await readEntry(join(root, path)));
  return { root, head, files };
}

/** Those of `paths` the commit holds as files. */
export async function pathsInCommit(root: string, commit: string, paths: readonly string[]): Promise<string[]> {
  const listed = await readGit(root, ["ls-tree", "-r", "-z", "--name-only", "--full-tree", commit, "--", ...paths.map((p) => `:(top,literal)${p}`)]);
  const held = new Set(listed.split("\0"));
  return paths.filter((path) => held.has(path));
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
  // `-r` lists files only, so a path that was a folder in HEAD is an absent file.
  const listed = await readGit(copies.root, ["ls-tree", "-r", "-z", "--full-tree", copies.head, "--", ...paths.map((p) => `:(top,literal)${p}`)]);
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
    await readGit(copies.root, [...noHooks, "read-tree", copies.head], { env });
    await readGit(copies.root, [...noHooks, "checkout-index", "-f", `--prefix=${tree}/`, "--", ...wanted], { env });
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
 *
 * Everything is removed before anything is written, parents first: a folder
 * that took a file's place goes whole, a file that took a folder's place is
 * out of the way of the files under it, and nothing is removed through a link
 * that took a folder's place.
 */
export async function restoreFiles(copies: FileCopies, paths: readonly string[]): Promise<void> {
  // Git lists a repository inside this one as a single folder, so what is in it was never copied.
  const nested = paths.find((path) => path.endsWith("/"));
  if (nested) throw new Error(`${nested} is a repository of its own, which cannot be put back`);
  const fromHead = await copiesFromHead(copies, paths.filter((path) => !copies.files.has(path)));
  for (const path of [...paths].sort()) await rm(join(copies.root, path), { recursive: true, force: true });
  for (const path of paths) await writeEntry(join(copies.root, path), copies.files.get(path) ?? fromHead.get(path)!);
}

/**
 * The index's entries by path, each as the `mode oid stage` lines git lists it
 * with. One that only announces a file (`git add -N`) ends in {@link INTENT_TO_ADD}.
 */
export type IndexEntries = Map<string, string[]>;

const INTENT_TO_ADD = " intent-to-add";
/** The empty file's object id, in SHA-1 and SHA-256 repositories. */
const EMPTY_BLOBS = [
  "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391",
  "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813",
];

/** Read the index of the repository at `root`, conflict stages included. */
export async function readIndex(root: string): Promise<IndexEntries> {
  const entries: IndexEntries = new Map();
  for (const line of (await readGit(root, ["ls-files", "--stage", "-z"])).split("\0").filter(Boolean)) {
    const tab = line.indexOf("\t");
    const path = line.slice(tab + 1);
    entries.set(path, [...(entries.get(path) ?? []), line.slice(0, tab)]);
  }
  // Git lists an announced file like a staged empty one.
  const empty = [...entries].filter(([, [line]]) => EMPTY_BLOBS.includes(line!.split(" ")[1]!));
  if (empty.length === 0) return entries;
  const announced = await intentToAddPaths(root);
  for (const [path, [line]] of empty) {
    if (announced.has(path)) entries.set(path, [`${line}${INTENT_TO_ADD}`]);
  }
  return entries;
}

/** The paths `git add -N` announced: those whose difference from HEAD depends on whether git is told to see them. */
async function intentToAddPaths(root: string): Promise<Set<string>> {
  const compare = async (visibility: string): Promise<Map<string, string>> => {
    const args = ["diff", "--cached", visibility, "--name-status", "--no-renames", "-z"];
    const fields = (await readGit(root, args)).split("\0");
    const statuses = new Map<string, string>();
    for (let i = 0; i + 1 < fields.length; i += 2) statuses.set(fields[i + 1]!, fields[i]!);
    return statuses;
  };
  const [seen, unseen] = await Promise.all([compare("--ita-visible-in-index"), compare("--ita-invisible-in-index")]);
  return new Set([...seen.keys(), ...unseen.keys()].filter((path) => seen.get(path) !== unseen.get(path)));
}

/** Paths whose index entry differs between two readings. */
export function changedIndexPaths(before: IndexEntries, after: IndexEntries): string[] {
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((path) => before.get(path)?.join() !== after.get(path)?.join());
}

/**
 * Put the index entries of `paths` back as `before` had them. Only those: what
 * somebody else staged since stays staged. Hooks are off, as this is an undo.
 */
export async function restoreIndex(copies: Pick<FileCopies, "root" | "head">, before: IndexEntries, paths: readonly string[]): Promise<void> {
  if (paths.length === 0) return;
  // A zero mode removes the path; the object id only has to have the repository's length.
  const noObject = "0".repeat(copies.head?.length ?? 40);
  // Every path is removed first, so a file and a folder of one name cannot collide.
  const announced = new Set(paths.filter((path) => before.get(path)?.[0]?.endsWith(INTENT_TO_ADD)));
  const lines = [
    ...paths.map((path) => `0 ${noObject}\t${path}`),
    ...paths.filter((path) => !announced.has(path))
      .flatMap((path) => (before.get(path) ?? []).map((entry) => `${entry}\t${path}`)),
  ];
  const scratch = await mkdtemp(join(tmpdir(), "hench-index-"));
  try {
    const hooks = join(scratch, "hooks");
    await mkdir(hooks);
    const noHooks = ["-c", `core.hooksPath=${hooks}`];
    await readGit(copies.root, [...noHooks, "update-index", "-z", "--index-info"], { input: `${lines.join("\0")}\0` });
    if (announced.size === 0) return;
    // `--index-info` cannot announce a file, and `add -N` needs one of that
    // name: a stand-in, as the real one may be gone or be a folder by now.
    const tree = join(scratch, "tree");
    for (const path of announced) {
      const mode = before.get(path)![0]!.startsWith("100755") ? 0o755 : 0o644;
      await writeEntry(join(tree, path), { kind: "file", bytes: Buffer.alloc(0), mode });
    }
    const gitDir = (await readGit(copies.root, ["rev-parse", "--absolute-git-dir"])).trim();
    const add = ["add", "--intent-to-add", "--force", "--pathspec-from-file=-", "--pathspec-file-nul"];
    await readGit(tree, [...noHooks, "-c", "core.fsmonitor=false", ...add], {
      env: { ...process.env, GIT_DIR: gitDir, GIT_WORK_TREE: tree, GIT_LITERAL_PATHSPECS: "1" },
      input: `${[...announced].join("\0")}\0`,
    });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** The index at one moment, with what {@link unstageSince} needs to put it back. */
export interface IndexSnapshot {
  /** Repository root the entries' paths are under. */
  root: string;
  /** HEAD then; undefined on an unborn branch. */
  head?: string;
  entries: IndexEntries;
}

export async function snapshotIndex(projectDir: string): Promise<IndexSnapshot> {
  const root = (await readGit(projectDir, ["rev-parse", "--show-toplevel"])).trim();
  return { root, head: await readHead(root), entries: await readIndex(root) };
}

/**
 * Put back the index entries of those of `paths` that changed since `before`.
 * Git lists a repository inside this one with a trailing slash; its index
 * entry has none.
 */
export async function unstageSince(before: IndexSnapshot, paths: readonly string[]): Promise<void> {
  const wanted = new Set(paths.map((path) => path.replace(/\/$/, "")));
  const changed = changedIndexPaths(before.entries, await readIndex(before.root));
  await restoreIndex(before, before.entries, changed.filter((path) => wanted.has(path)));
}

/** One hash over the contents, modes and links `paths` have in the tree now. */
export async function hashFiles(root: string, paths: readonly string[]): Promise<string> {
  const hash = createHash("sha256");
  for (const path of [...paths].sort()) {
    const now = await readEntry(join(root, path), true);
    hash.update(`${path}\0${now.kind}\0`);
    if (now.kind === "file") hash.update(`${now.mode}\0${now.bytes.length}\0`).update(now.bytes);
    if (now.kind === "link") hash.update(`${now.target.length}\0`).update(now.target);
  }
  return hash.digest("hex");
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

/** The `git diff` text of the folders `a` and `b` under `cwd`; `what` names them in an error. */
async function diffFolders(cwd: string, diffArgs: readonly string[], what: string): Promise<string> {
  // The folders are named a and b, so they are the prefixes. Exit code 1 means "they differ".
  const args = ["-c", "core.quotePath=false", "diff", ...diffArgs, "--no-index", "--src-prefix=", "--dst-prefix=", "--", "a", "b"];
  const result = await exec("git", args, { cwd, timeout: GIT_TIMEOUT, maxBuffer: GIT_MAX_BUFFER });
  if (!result.launched || (result.exitCode !== 0 && result.exitCode !== 1)) {
    throw new Error(`git diff of ${what} failed: ${result.stderr.trim() || result.error?.message || `exit ${result.exitCode}`}`);
  }
  return result.stdout;
}

/**
 * Write one patch of `paths`, from their copies to the tree now, to `file`.
 * Git writes it, binary files included, so no byte is lost in decoding.
 *
 * @returns false, with no file written, when every path is as it was.
 */
export async function writePatchSinceCopies(
  copies: FileCopies,
  paths: readonly string[],
  diffArgs: readonly string[],
  file: string,
): Promise<boolean> {
  const fromHead = await copiesFromHead(copies, paths.filter((path) => !copies.files.has(path)));
  const scratch = await mkdtemp(join(tmpdir(), "hench-file-patch-"));
  try {
    await mkdir(join(scratch, "a"));
    await mkdir(join(scratch, "b"));
    for (const path of paths) {
      await writeEntry(join(scratch, "a", path), copies.files.get(path) ?? fromHead.get(path)!);
      await writeEntry(join(scratch, "b", path), await readEntry(join(copies.root, path), true));
    }
    const patch = join(scratch, "patch");
    await diffFolders(scratch, [...diffArgs, "--binary", `--output=${patch}`], "the files");
    if ((await lstat(patch)).size === 0) return false;
    await mkdir(dirname(file), { recursive: true });
    await copyFile(patch, file);
    return true;
  } finally {
    await rm(scratch, { recursive: true, force: true });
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
      await writeEntry(join(pair, "b", path), await readEntry(join(copies.root, path), true));
      const text = await diffFolders(pair, diffArgs, path);
      if (text) out.push({ path, text });
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  return out;
}

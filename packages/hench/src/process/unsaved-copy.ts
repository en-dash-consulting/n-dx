/**
 * The copy of a person's unsaved files a `--keep-unsaved` run makes before
 * anything else, at `<git common dir>/ndx/unsaved/<run id>/`:
 *
 * - `files/<path>`: each file as it was in the folder.
 * - `index/<object id>`: the staged version, where the folder holds another one.
 * - `list.json`: path, kind, mode, index entry and hash of each, and the commit
 *   the folder was at.
 * - `replaced/<n>/`: the same again, for what stood there when a person put
 *   files back (unsaved-put-back.ts).
 *
 * Plain files, and never git objects under a ref: a mirror push or a bundle
 * would take those along. The folder is readable by its owner only.
 *
 * Which files these are and when a copy goes is decided by the run
 * (agent/lifecycle/keep-unsaved-start.ts). Nothing here deletes a finished copy
 * but {@link removeCopy}.
 *
 * @module hench/process/unsaved-copy
 */

import { constants } from "node:fs";
import { access, chmod, copyFile, lstat, mkdir, readdir, readFile, readlink, rename, rm, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { getGitCommonDir } from "../prd/llm-gateway.js";
import type { UnsavedFile } from "../schema/index.js";
import { repoRelativePrefix } from "../store/artifacts.js";
import { warn } from "../types/output.js";
import { execStdout, getCurrentHead } from "./exec.js";
import { execCheckedGit } from "./git-mutation.js";
import { isPidAlive } from "./run-liveness.js";
import { ABSENT, readTreeFacts } from "./tree-files.js";
import {
  changedUnsavedFiles, hashFile, hashUnsaved, INTENT_TO_ADD, type RecordedEntry,
} from "./unsaved-files.js";

const GIT_TIMEOUT = 30_000;
const PARTIAL_PREFIX = ".partial-";
const LIST_FILE = "list.json";
const REMOVAL = { recursive: true, force: true, maxRetries: 3, retryDelay: 50 };

export type CopiedKind = "file" | "link" | "folder" | "missing";

export interface CopiedFile extends UnsavedFile {
  /** `folder`: a repository of its own, or a plain folder. `missing`: there was no file, only an index entry. */
  kind: CopiedKind;
  /** Permission bits; null for a link and a missing file. */
  mode: number | null;
  /** The person had staged it. One that was not has the index entry of whatever commit the folder is at. */
  staged: boolean;
  /** Object ids saved under `index/`. */
  objects?: string[];
}

export interface CopyList {
  version: 1;
  /** Id of the run the copy was made for. */
  run: string;
  createdAt: string;
  /** Root of the worktree the files are in, for people. */
  folder: string;
  /** That worktree's git directory below the common one, `""` for the main one: it survives a move of the folder. */
  worktree: string;
  /** The process that made it. */
  pid: number;
  /** The project it was built in, below that worktree: its lock says whether the build still runs. Left out by older versions. */
  project?: string;
  /** The commit the folder was at; left out before the first one. */
  head?: string;
  files: CopiedFile[];
}

/** A copy could not be written, or does not hold what the files held. */
export class UnsavedCopyError extends Error {
  constructor(readonly paths: readonly string[], cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "UnsavedCopyError";
  }
}

/** Where the copies of this repository are, or null outside one. */
export function copiesDir(projectDir: string): string | null {
  const common = getGitCommonDir(projectDir);
  return common ? join(common, "ndx", "unsaved") : null;
}

/** The git directory of this worktree, absolute. */
export async function gitDirOf(dir: string): Promise<string> {
  const out = (await execStdout("git", ["rev-parse", "--git-dir"], { cwd: dir, timeout: GIT_TIMEOUT })).trim();
  if (!out) throw new Error(`git could not say where its directory for ${dir} is`);
  return resolve(dir, out);
}

/** This worktree's git directory below the common one; `""` for the main worktree. */
export function worktreeName(projectDir: string, gitDir: string): string {
  const common = getGitCommonDir(projectDir);
  // Both are read from git; only the last part tells worktrees apart, so links in the path do not matter.
  return common && basename(dirname(gitDir)) === "worktrees" ? `worktrees/${basename(gitDir)}` : "";
}

/** Copy one file or link, and check that the copy holds the same. */
async function copyLeaf(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  const entry = await lstat(from);
  if (entry.isSymbolicLink()) await symlink(await readlink(from, { encoding: "buffer" }), to);
  else {
    await copyFile(from, to, constants.COPYFILE_FICLONE);
    await chmod(to, entry.mode & 0o7777);
  }
  if (await hashFile(to, false) !== await hashFile(from, false)) throw new Error("the copy is not the same as the file");
}

/** Copy all a folder holds. Sockets and the like, which hold nothing, are left out. */
export async function copyTree(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const [source, target] = [join(from, entry.name), join(to, entry.name)];
    if (entry.isDirectory()) await copyTree(source, target);
    else if (entry.isFile() || entry.isSymbolicLink()) await copyLeaf(source, target);
  }
}

async function describe(absPath: string, file: UnsavedFile): Promise<Pick<CopiedFile, "kind" | "mode">> {
  const entry = await lstat(absPath).catch(() => undefined);
  if (!entry || (file.file === ABSENT && entry.isDirectory())) return { kind: "missing", mode: null };
  if (entry.isSymbolicLink()) return { kind: "link", mode: null };
  return { kind: entry.isDirectory() ? "folder" : "file", mode: entry.mode & 0o7777 };
}

/** Object ids an index entry names, submodule commits and empty ones left out. */
export function entryObjects(index: string): string[] {
  if (index === "" || index === INTENT_TO_ADD) return [];
  const fields = index.split(" ");
  const half = fields.length === 6 ? 3 : 1;
  return fields.slice(half, half * 2).filter((id, i) => !/^0+$/.test(id) && fields[i] !== "160000");
}

/** Write one blob, bytes as git has them, to `<dir>/index/<id>`. */
async function saveObject(gitDir: string, dir: string, id: string): Promise<void> {
  const into = join(dir, "index");
  await mkdir(into, { recursive: true });
  // `cat-file` would come back as text. This writes a file in the directory it runs in.
  const { stdout } = await execCheckedGit(into, ["unpack-file", id], GIT_TIMEOUT, { ...process.env, GIT_DIR: gitDir, GIT_WORK_TREE: into });
  await rename(join(into, stdout.trim()), join(into, id));
  const again = await execCheckedGit(into, ["hash-object", "--no-filters", "--", id], GIT_TIMEOUT, {
    ...process.env, GIT_DIR: gitDir, GIT_WORK_TREE: into,
  });
  if (again.stdout.trim() !== id) throw new Error("the copy of its staged version is not the same");
}

/**
 * Write `entries` into `dir` as they are in the folder now, and give back the
 * list. Each is checked against its record once it is written. The first that
 * fails is thrown as an {@link UnsavedCopyError}; with `onFailure` each is told
 * there and the others go on.
 */
export async function writeCopies(
  projectDir: string,
  dir: string,
  entries: readonly RecordedEntry[],
  onFailure?: (path: string, reason: Error) => void,
): Promise<CopiedFile[]> {
  const { root, trackMode } = await readTreeFacts(projectDir);
  const gitDir = await gitDirOf(projectDir);
  const files: CopiedFile[] = [];
  for (const { staged, unstaged, ...file } of entries) {
    const from = join(root, file.path);
    const to = join(dir, "files", file.path);
    try {
      const facts = await describe(from, file);
      if (facts.kind === "folder") await copyTree(from, to);
      else if (facts.kind !== "missing") await copyLeaf(from, to);
      // A run does not start over a repository of its own, so a folder is one that stands in a file's place now.
      const isLeaf = facts.kind === "file" || facts.kind === "link";
      const now = isLeaf ? await hashFile(to, trackMode) : await hashUnsaved(from, trackMode);
      if (now !== file.file) throw new Error("it changed while n-dx was copying it");
      const objects = staged && unstaged ? entryObjects(file.index) : [];
      for (const id of objects) await saveObject(gitDir, dir, id);
      files.push({ ...file, ...facts, staged, ...(objects.length > 0 ? { objects } : {}) });
    } catch (err) {
      if (!onFailure) throw new UnsavedCopyError([file.path], err);
      onFailure(file.path, err as Error);
    }
  }
  return files;
}

export async function writeList(dir: string, list: unknown): Promise<void> {
  const file = join(dir, LIST_FILE);
  await writeFile(`${file}.new`, `${JSON.stringify(list, null, 2)}\n`, { mode: 0o600 });
  await rename(`${file}.new`, file);
}

/** Make the copy for `run`. It appears under its name only once it is whole. */
export async function createCopy(projectDir: string, run: string, entries: readonly RecordedEntry[]): Promise<CopyList> {
  const copies = copiesDir(projectDir);
  if (!copies) throw new UnsavedCopyError([], new Error("git could not say where its directory is"));
  const partial = join(copies, `${PARTIAL_PREFIX}${process.pid}-${run}`);
  const head = getCurrentHead(projectDir);
  try {
    await mkdir(copies, { recursive: true, mode: 0o700 });
    await chmod(copies, 0o700);
    await mkdir(partial, { mode: 0o700 });
    const list: CopyList = {
      version: 1, run, createdAt: new Date().toISOString(),
      folder: (await readTreeFacts(projectDir)).root,
      worktree: worktreeName(projectDir, await gitDirOf(projectDir)),
      pid: process.pid,
      project: await repoRelativePrefix(projectDir),
      ...(head ? { head } : {}),
      files: await writeCopies(projectDir, partial, entries),
    };
    await writeList(partial, list);
    // Renaming onto a folder with files in it fails, so an older copy cannot be written over.
    await rename(partial, join(copies, run));
    return list;
  } catch (err) {
    await rm(partial, REMOVAL).catch(() => undefined);
    throw err instanceof UnsavedCopyError ? err : new UnsavedCopyError([], err);
  }
}

/** Why no copy could be written here, or undefined. Writes nothing. */
export async function copyRefusal(projectDir: string): Promise<string | undefined> {
  let at = copiesDir(projectDir);
  while (at && !(await lstat(at).then(() => true, () => false)) && dirname(at) !== at) at = dirname(at);
  return at ? access(at, constants.W_OK | constants.X_OK).then(() => undefined, (err: Error) => err.message) : undefined;
}

/** Copied files whose permission bits are no longer what they were. Their hash holds only the owner's execute bit. */
export async function otherModes(root: string, files: readonly CopiedFile[]): Promise<Set<string>> {
  const paths = new Set<string>();
  for (const { path, kind, mode } of files) {
    if (kind !== "file") continue;
    const entry = await lstat(join(root, path)).catch(() => undefined);
    if (entry?.isFile() && (entry.mode & 0o7777) !== mode) paths.add(path);
  }
  return paths;
}

/** {@link changedUnsavedFiles}, and those with other permission bits. */
export async function changedCopiedFiles(projectDir: string, files: readonly CopiedFile[]): Promise<string[]> {
  if (files.length === 0) return [];
  const { root } = await readTreeFacts(projectDir);
  const changed = await otherModes(root, files);
  for (const path of await changedUnsavedFiles(projectDir, files)) changed.add(path);
  return files.map((file) => file.path).filter((path) => changed.has(path));
}

/** Every finished copy of this repository, oldest first. One that cannot be read is named and left out. */
export async function readCopies(projectDir: string): Promise<CopyList[]> {
  const copies = copiesDir(projectDir);
  const names = copies ? await readdir(copies).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return [];
    throw err;
  }) : [];
  const lists: CopyList[] = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const dir = join(copies!, name);
    try {
      lists.push(JSON.parse(await readFile(join(dir, LIST_FILE), "utf-8")) as CopyList);
    } catch (err) {
      // A build in another worktree may have removed its copy just now.
      if (!(await lstat(dir).then(() => true, () => false))) continue;
      warn(`n-dx could not read the copy of unsaved files in ${dir}: ${(err as Error).message}`);
    }
  }
  return lists.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Remove what a process stopped while still copying left, its run had not begun, or while removing a copy. */
export async function clearUnfinishedCopies(projectDir: string): Promise<void> {
  const copies = copiesDir(projectDir);
  for (const name of copies ? await readdir(copies).catch(() => []) : []) {
    const pid = name.startsWith(PARTIAL_PREFIX) ? Number.parseInt(name.slice(PARTIAL_PREFIX.length), 10) : 0;
    if (pid && !isPidAlive(pid)) await rm(join(copies!, name), REMOVAL);
  }
}

/** Those of `paths` a copy was made of that it no longer holds as it was made: somebody changed or deleted it. */
export async function lostFromCopy(projectDir: string, run: string, paths: readonly string[]): Promise<string[]> {
  const dir = copyDir(projectDir, run);
  const { trackMode } = await readTreeFacts(projectDir);
  const files = await readFile(join(dir, LIST_FILE), "utf-8")
    .then((text) => new Map((JSON.parse(text) as CopyList).files.map((file) => [file.path, file])), () => undefined);
  const lost: string[] = [];
  for (const path of paths) {
    const file = files?.get(path);
    const objects = await Promise.all((file?.objects ?? []).map((id) => access(join(dir, "index", id)).then(() => true, () => false)));
    const holds = file && (file.kind === "missing" || await hashFile(join(dir, "files", path), trackMode).catch(() => "") === file.file);
    if (!holds || objects.includes(false)) lost.push(path);
  }
  return lost;
}

/** The folder of one copy. */
export function copyDir(projectDir: string, run: string): string {
  const dir = join(copiesDir(projectDir) ?? "", run);
  if (!/^[\w-]+$/.test(run) || relative(dirname(dir), dir) !== run) throw new Error(`not a run id: ${run}`);
  return dir;
}

/** Forget `paths` of a copy, whose own commit holds them now; the last one takes the copy with it. */
export async function dropFromCopy(projectDir: string, list: CopyList, paths: ReadonlySet<string>): Promise<CopyList> {
  const left = { ...list, files: list.files.filter((file) => !paths.has(file.path)) };
  if (left.files.length === 0) {
    await removeCopy(projectDir, list.run);
    return left;
  }
  const dir = copyDir(projectDir, list.run);
  await writeList(dir, left);
  for (const path of paths) await rm(join(dir, "files", path), REMOVAL);
  return left;
}

/** Delete a whole copy. It loses its name first, so one half deleted is never read, and {@link clearUnfinishedCopies} finds it. */
export async function removeCopy(projectDir: string, run: string): Promise<void> {
  const dir = copyDir(projectDir, run);
  const partial = join(dirname(dir), `${PARTIAL_PREFIX}${process.pid}-${run}`);
  try {
    await rename(dir, partial);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
  await rm(partial, REMOVAL);
}

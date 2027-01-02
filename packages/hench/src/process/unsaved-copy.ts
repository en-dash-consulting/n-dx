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
 * The save points (save-points.ts) are kept the same way in a folder of their
 * own, so what is not about a run takes the folder to work in.
 *
 * @module hench/process/unsaved-copy
 */

import { randomUUID } from "node:crypto";
import { constants, copyFileSync, linkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import {
  access, chmod, copyFile, lstat, mkdir, readdir, readFile, readlink, rename, rm, statfs, symlink, writeFile,
} from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { getGitCommonDir } from "../prd/llm-gateway.js";
import type { UnsavedFile } from "../schema/index.js";
import { warn } from "../types/output.js";
import { execStdout, getCurrentHead } from "./exec.js";
import { execCheckedGit, NO_HOOKS } from "./git-mutation.js";
import { readKnownTree, refuseUnansweredRepository } from "./known-tree.js";
import { isPidAlive } from "./run-liveness.js";
import { ABSENT } from "./tree-files.js";
import {
  changedUnsavedFiles, hashFile, hashRecorded, INTENT_TO_ADD, type RecordedEntry,
} from "./unsaved-files.js";
import { otherModes } from "./unsaved-modes.js";

const GIT_TIMEOUT = 30_000;
/** What a folder of ours that is still being written is called, before the id of the process that does. */
export const PARTIAL_PREFIX = ".partial-";
const LIST_FILE = "list.json";
const REMOVAL = { recursive: true, force: true, maxRetries: 3, retryDelay: 50 };

export type CopiedKind = "file" | "link" | "folder" | "missing";

export interface CopiedFile extends UnsavedFile {
  /** `folder`: a repository of its own, or a plain folder. `missing`: there was no file, only an index entry. */
  kind: CopiedKind;
  /** Permission bits, also of a folder; null for a link and a missing file. */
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
  /** That worktree by its {@link worktreeName}, which survives a move of the folder. */
  worktree: string;
  /** The process that made it. */
  pid: number;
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

/** A worktree's git directory below the common one; `""` for the main worktree. Git uses that of a removed one again. */
export function worktreeDirName(gitDir: string): string {
  // Only the last part tells worktrees apart, so links in the path do not matter.
  return basename(dirname(gitDir)) === "worktrees" ? `worktrees/${basename(gitDir)}` : "";
}

/** Holds the mark of a linked worktree, in its own git directory: it moves along with that, and goes with it. */
const MARK_FILE = "ndx-worktree";

const hasCode = (err: unknown, code: string): boolean => (err as NodeJS.ErrnoException).code === code;

function readMark(gitDir: string): string | undefined {
  try {
    return readFileSync(join(gitDir, MARK_FILE), "utf-8");
  } catch (err) {
    if (hasCode(err, "ENOENT")) return undefined;
    throw err;
  }
}

/** Make the mark, whole from the start. Of two that do so at once the first one wins. */
function makeMark(gitDir: string): void {
  const mark = randomUUID();
  const [file, made] = [join(gitDir, MARK_FILE), join(gitDir, `${MARK_FILE}-${mark}`)];
  try {
    writeFileSync(made, mark, { mode: 0o600 });
    try {
      linkSync(made, file);
    } catch (err) {
      // The disk may have no links.
      if (!hasCode(err, "EEXIST")) copyFileSync(made, file, constants.COPYFILE_EXCL);
    }
  } catch (err) {
    if (!hasCode(err, "EEXIST")) throw err;
  } finally {
    rmSync(made, { force: true });
  }
}

/**
 * What tells this worktree from every other one the repository has or had: its
 * {@link worktreeDirName} and a random mark. `""` for the main one, which there
 * is only one of.
 */
export function worktreeName(gitDir: string): string {
  const name = worktreeDirName(gitDir);
  if (name === "") return name;
  if (readMark(gitDir) === undefined) makeMark(gitDir);
  return `${name}/${readMark(gitDir)}`;
}

/** A worktree by its name, and the folder it is in. */
export type Worktree = Pick<CopyList, "worktree" | "folder">;

/** The worktree `projectDir` is in. Throws when git does not say. */
export async function worktreeOf(projectDir: string): Promise<Worktree> {
  const { root, inRepository } = await readKnownTree(projectDir);
  if (!inRepository) throw new Error("Git did not say where this folder is in its repository.");
  return { folder: root, worktree: worktreeName(await gitDirOf(projectDir)) };
}

/** Whether a copy was made in the worktree `here`. One from before there were marks was when it names the same folder. */
export function isOfWorktree(made: Worktree, here: Worktree): boolean {
  if (made.worktree === here.worktree) return true;
  return /^worktrees\/[^/]+$/.test(made.worktree) && here.worktree.startsWith(`${made.worktree}/`) && made.folder === here.folder;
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
  // What answers to the name of a missing file is a plain folder, or a file by its name in another case.
  if (!entry || file.file === ABSENT) return { kind: "missing", mode: null };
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
  const git = async (...args: string[]): Promise<string> => (await execCheckedGit(
    into, args, GIT_TIMEOUT, { ...process.env, GIT_DIR: gitDir, GIT_WORK_TREE: into }, { hooksPath: NO_HOOKS },
  )).stdout.trim();
  // `cat-file` would come back as text. This writes a file in the directory it runs in.
  const written = await git("unpack-file", id);
  await rename(join(into, written), join(into, id));
  if (await git("hash-object", "--no-filters", "--", id) !== id) throw new Error("the copy of its staged version is not the same");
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
  const { root, trackMode } = await readKnownTree(projectDir);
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
      const now = isLeaf ? await hashFile(to, trackMode) : await hashRecorded(root, file, trackMode);
      if (now !== file.file) throw new Error("it changed while n-dx was copying it");
      const objects = staged && (unstaged || file.ignored) ? entryObjects(file.index) : [];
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

/** What the list of a copy says of where and when it was made. */
export type CopyOrigin = Pick<CopyList, "version" | "createdAt" | "folder" | "worktree" | "pid" | "head">;

export async function originOf(projectDir: string): Promise<CopyOrigin> {
  const head = getCurrentHead(projectDir);
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    ...await worktreeOf(projectDir),
    pid: process.pid,
    ...(head ? { head } : {}),
  };
}

/** Make the copy for `run`. */
export async function createCopy(projectDir: string, run: string, entries: readonly RecordedEntry[]): Promise<CopyList> {
  const copies = copiesDir(projectDir);
  if (!copies) throw new UnsavedCopyError([], new Error("git could not say where its directory is"));
  return createIn(copies, run, async (dir): Promise<CopyList> => ({
    ...await originOf(projectDir), run,
    files: await writeCopies(projectDir, dir, entries),
  }));
}

/**
 * Make one copy under `copies`: `fill` writes it and gives back its list. It
 * appears under its name only once it is whole.
 */
export async function createIn<L>(copies: string, id: string, fill: (dir: string) => Promise<L>): Promise<L> {
  const partial = join(copies, `${PARTIAL_PREFIX}${process.pid}-${id}`);
  try {
    await mkdir(copies, { recursive: true, mode: 0o700 });
    await chmod(copies, 0o700);
    await mkdir(partial, { mode: 0o700 });
    const list = await fill(partial);
    await writeList(partial, list);
    // Renaming onto a folder with files in it fails, so an older copy cannot be written over.
    await rename(partial, join(copies, id));
    return list;
  } catch (err) {
    await rm(partial, REMOVAL).catch(() => undefined);
    throw err instanceof UnsavedCopyError ? err : new UnsavedCopyError([], err);
  }
}

/** The folder the copies are in, or the closest one above it that is there already. */
async function copiesDirSoFar(projectDir: string): Promise<string | null> {
  let at = copiesDir(projectDir);
  while (at && !(await lstat(at).then(() => true, () => false)) && dirname(at) !== at) at = dirname(at);
  return at;
}

/** Why no copy could be written here, or undefined. Writes nothing. */
export async function copyRefusal(projectDir: string): Promise<string | undefined> {
  const at = await copiesDirSoFar(projectDir);
  return at ? access(at, constants.W_OK | constants.X_OK).then(() => undefined, (err: Error) => err.message) : undefined;
}

/** How many bytes the disk `dir` is on has left for this user. */
export async function roomAt(dir: string): Promise<number> {
  const { bavail, bsize } = await statfs(dir);
  return bavail * bsize;
}

/**
 * Whether the disk has room for a copy of these files. A disk that copies
 * without taking room is not told apart: too careful there, never too late.
 */
export async function hasRoomFor(projectDir: string, files: readonly Pick<UnsavedFile, "path">[], room = roomAt): Promise<boolean> {
  const at = await copiesDirSoFar(projectDir);
  if (!at) return true;
  const { root } = await readKnownTree(projectDir);
  let size = 0;
  for (const { path } of files) size += await sizeOf(join(root, path));
  return size <= await room(at);
}

/** What a file, or all a folder holds, takes. Nothing for one that is not there. */
async function sizeOf(path: string): Promise<number> {
  const entry = await lstat(path).catch(() => undefined);
  if (!entry?.isDirectory()) return entry?.size ?? 0;
  let size = 0;
  for (const name of await readdir(path)) size += await sizeOf(join(path, name));
  return size;
}

/** {@link changedUnsavedFiles}, and those with other permission bits. */
export async function changedCopiedFiles(projectDir: string, files: readonly CopiedFile[]): Promise<string[]> {
  if (files.length === 0) return [];
  const { root } = await readKnownTree(projectDir);
  const changed = await otherModes(root, files);
  for (const path of await changedUnsavedFiles(projectDir, files)) changed.add(path);
  return files.map((file) => file.path).filter((path) => changed.has(path));
}

/** Every finished copy of this repository, oldest first. Throws when git does not say where they are. */
export async function readCopies(projectDir: string): Promise<CopyList[]> {
  const copies = copiesDir(projectDir);
  if (copies) return readLists<CopyList>(copies);
  refuseUnansweredRepository(projectDir);
  return [];
}

/** The lists of the finished copies under `copies`, oldest first. One that cannot be read is named and left out. */
export async function readLists<L extends { createdAt: string }>(copies: string): Promise<L[]> {
  const names = await readdir(copies).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return [];
    throw err;
  });
  const lists: L[] = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const dir = join(copies, name);
    try {
      lists.push(JSON.parse(await readFile(join(dir, LIST_FILE), "utf-8")) as L);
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
  if (copies) await clearUnfinishedIn(copies);
}

export async function clearUnfinishedIn(copies: string): Promise<void> {
  for (const name of await readdir(copies).catch(() => [])) {
    const pid = name.startsWith(PARTIAL_PREFIX) ? Number.parseInt(name.slice(PARTIAL_PREFIX.length), 10) : 0;
    if (pid && !isPidAlive(pid)) await rm(join(copies, name), REMOVAL);
  }
}

/** Whether a copy still holds a file as it was made. */
export async function isHeld(dir: string, file: Pick<CopiedFile, "path" | "kind" | "file">, trackMode: boolean): Promise<boolean> {
  return file.kind === "missing" || await hashFile(join(dir, "files", file.path), trackMode).catch(() => "") === file.file;
}

/** Those of `paths` a copy was made of that it no longer holds as it was made: somebody changed or deleted it. */
export async function lostFromCopy(projectDir: string, run: string, paths: readonly string[]): Promise<string[]> {
  // Nobody can look then, and the copy was made.
  if (!copiesDir(projectDir)) return [];
  const dir = copyDir(projectDir, run);
  const { trackMode } = await readKnownTree(projectDir);
  const files = await readFile(join(dir, LIST_FILE), "utf-8")
    .then((text) => new Map((JSON.parse(text) as CopyList).files.map((file) => [file.path, file])), () => undefined);
  const lost: string[] = [];
  for (const path of paths) {
    const file = files?.get(path);
    const objects = await Promise.all((file?.objects ?? []).map((id) => access(join(dir, "index", id)).then(() => true, () => false)));
    if (!file || !(await isHeld(dir, file, trackMode)) || objects.includes(false)) lost.push(path);
  }
  return lost;
}

/**
 * The folder of one copy. Throws when git does not say where it is: a path
 * without that part is one below the folder n-dx was started in.
 */
export function copyDir(projectDir: string, run: string): string {
  const copies = copiesDir(projectDir);
  if (!copies) throw new Error("Git did not say where the copies of unsaved files are.");
  return dirIn(copies, run);
}

/** The folder of the copy `id` under `copies`. */
export function dirIn(copies: string, id: string): string {
  const dir = join(copies, id);
  if (!/^[\w-]+$/.test(id) || relative(dirname(dir), dir) !== id) throw new Error(`not an id: ${id}`);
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

/** Delete a whole copy. */
export async function removeCopy(projectDir: string, run: string): Promise<void> {
  await removeIn(dirname(copyDir(projectDir, run)), run);
}

/**
 * Delete the copy `id` under `copies`. It loses its name first, so one half deleted is never read, and
 * {@link clearUnfinishedCopies} finds it.
 */
export async function removeIn(copies: string, id: string): Promise<void> {
  const dir = dirIn(copies, id);
  const partial = join(copies, `${PARTIAL_PREFIX}${process.pid}-${id}`);
  try {
    await rename(dir, partial);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
  await rm(partial, REMOVAL);
}

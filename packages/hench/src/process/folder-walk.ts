/**
 * The walk over the files of a stopped step, from the state they are in to the
 * one they go to, for setting it aside and for bringing it back (set-aside.ts).
 *
 * All or nothing: a file is looked at right before it is replaced, and the
 * index is swapped in one go at the end. Any failure undoes what was done. A
 * killed walk leaves each file in one of the two states, so doing it again
 * finishes it.
 *
 * @module hench/process/folder-walk
 */

import { constants, existsSync } from "node:fs";
import { copyFile, link, lstat, readdir, rename, rm, rmdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { repoRelativePrefix } from "../store/artifacts.js";
import { isPidAlive } from "./run-liveness.js";
import { reasonOf, SavePointRefused, type FileState } from "./save-points.js";
import { withScratchIndex } from "./scratch-index.js";
import { ABSENT, readTreeFacts } from "./tree-files.js";
import { fold, hashRecorded, hashUnsaved, readList } from "./unsaved-files.js";
import { bareEntry, besidePrefix, putEntries, putLeaf, readNow } from "./unsaved-put-back.js";

export interface WalkOptions {
  /** Called before each file is looked at for the last time. For tests: to change one just then, or to stop there. */
  beforeFile?: (path: string) => void | Promise<void>;
  /** Called once every file has moved, before git's index does. For tests too. */
  beforeIndex?: () => void | Promise<void>;
}

/** Where the folder is, as everything below needs it. */
export interface Place {
  projectDir: string;
  root: string;
  trackMode: boolean;
  prefix: string;
}

export async function placeOf(projectDir: string): Promise<Place> {
  const { root, trackMode } = await readTreeFacts(projectDir);
  return { projectDir, root, trackMode, prefix: await repoRelativePrefix(projectDir) };
}

export const changedMeanwhile = (paths: readonly string[]): SavePointRefused => new SavePointRefused(
  "changed-meanwhile", "Some files changed while n-dx was working on them, so everything was left as it was.", paths,
);

export const gitBusy = (): SavePointRefused => new SavePointRefused(
  "git-busy", "Git is working in this folder, or was stopped while it did. Wait until it has finished, then try again.",
);

export interface Move {
  path: string;
  from: FileState;
  to: FileState;
  /** Folder in the save point that holds the file as in `from`, and as in `to`. */
  sources: { from: string; to: string };
  objects?: string[];
}

export const turned = (move: Move): Move =>
  ({ ...move, from: move.to, to: move.from, sources: { from: move.sources.to, to: move.sources.from } });

const sameFile = (a: FileState, b: FileState): boolean => a.file === b.file && a.mode === b.mode;
const sameIndex = (a: FileState, b: FileState): boolean => bareEntry(a.index) === bareEntry(b.index) && a.flag === b.flag;

export async function modeOf(absPath: string): Promise<number | null> {
  const entry = await lstat(absPath).catch(() => undefined);
  return entry?.isFile() ? entry.mode & 0o7777 : null;
}

/** The files of `moves` as they are now. */
async function statesNow({ projectDir, root }: Place, moves: readonly Move[]): Promise<Map<string, FileState>> {
  const expected = moves.map(({ path, from, to }) => ({ path, file: to.file === ABSENT ? ABSENT : from.file }));
  const states = new Map<string, FileState>();
  for (const [path, { file, index, flag }] of await readNow(projectDir, expected)) {
    states.set(path, { path, file, index, mode: file === ABSENT ? null : await modeOf(join(root, path)), ...(flag ? { flag } : {}) });
  }
  return states;
}

/** Every file in a folder, ignored ones too. */
async function filesIn(root: string, path: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(join(root, path), { withFileTypes: true })) {
    const inside = `${path}/${entry.name}`;
    if (entry.isDirectory()) found.push(...await filesIn(root, inside));
    else found.push(inside);
  }
  return found;
}

/** What of a {@link Move} says whether something is in its way. */
interface FileMove {
  path: string;
  from: Pick<FileState, "file">;
  to: Pick<FileState, "file">;
}

/** What stands where files have to go and does not go away on the walk. */
async function findInTheWay(root: string, moves: readonly FileMove[]): Promise<string[]> {
  const goes = new Set(moves.filter(({ to }) => to.file === ABSENT).map(({ path }) => path));
  const goesFolded = new Set([...goes].map(fold));
  const inTheWay = new Set<string>();
  for (const { path, from, to } of moves) {
    if (to.file === ABSENT) continue;
    const parts = path.split("/");
    let isFree = true;
    for (let i = 1; i < parts.length && isFree; i++) {
      const above = parts.slice(0, i).join("/");
      const entry = await lstat(join(root, above)).catch(() => undefined);
      if (entry?.isDirectory()) continue;
      if (entry && !goes.has(above)) inTheWay.add(above);
      isFree = false;
    }
    const stands = isFree ? await lstat(join(root, path)).catch(() => undefined) : undefined;
    if (stands?.isDirectory()) {
      for (const inside of await filesIn(root, path)) if (!goes.has(inside)) inTheWay.add(inside);
    }
    // It was found missing, so this is one by the same name in another case.
    if (stands && !stands.isDirectory() && from.file === ABSENT && !goesFolded.has(fold(path))) inTheWay.add(path);
  }
  return [...inTheWay];
}

export async function refuseInTheWay(...args: Parameters<typeof findInTheWay>): Promise<void> {
  const inTheWay = await findInTheWay(...args);
  if (inTheWay.length === 0) return;
  throw new SavePointRefused("in-the-way", "Other files are in the way, so nothing was changed. Move them, then try again.", inTheWay);
}

/** Whether a file is as `state` says, with nothing by another case of its name in its place. */
async function isAt({ root, trackMode }: Place, state: FileState): Promise<boolean> {
  const path = join(root, state.path);
  if (state.file !== ABSENT) return await hashRecorded(root, state, trackMode) === state.file && await modeOf(path) === state.mode;
  const stands = await lstat(path).catch(() => undefined);
  return !stands || (stands.isDirectory() && await hashUnsaved(path, trackMode) === ABSENT);
}

/**
 * Remove the folders above a file that are empty now, those in `keep` and the
 * project's own left. One that cannot be removed stays: git does not see it,
 * and the file itself has moved by then.
 */
async function removeEmptyAbove({ root, prefix }: Place, path: string, keep: ReadonlySet<string>): Promise<void> {
  for (let at = dirname(path); at !== "." && `${at}/` !== prefix && !keep.has(at); at = dirname(at)) {
    const isGone = await rmdir(join(root, at)).then(() => true, (err: NodeJS.ErrnoException) => err.code === "ENOENT");
    if (!isGone) return;
  }
}

/** Remove a folder that holds nothing but folders. */
async function removeEmptyTree(absPath: string): Promise<void> {
  for (const entry of await readdir(absPath, { withFileTypes: true })) {
    if (entry.isDirectory()) await removeEmptyTree(join(absPath, entry.name));
  }
  await rmdir(absPath);
}

/** `emptyTo` and `emptyFrom` are the folders that are empty in the state it goes to and comes from. */
async function makeMove(place: Place, move: Move, emptyTo: ReadonlySet<string>, emptyFrom: ReadonlySet<string>): Promise<void> {
  const { path, from, to, sources } = move;
  const at = join(place.root, path);
  const check = async (): Promise<void> => {
    if (!(await isAt(place, from))) throw changedMeanwhile([path]);
  };
  try {
    if (to.file === ABSENT) {
      await check();
      await rm(at);
      await removeEmptyAbove(place, path, emptyTo);
      return;
    }
    if ((await lstat(at).catch(() => undefined))?.isDirectory()) {
      await check();
      await removeEmptyTree(at);
    }
    await putLeaf(join(sources.to, path), at, to.mode, check);
  } catch (err) {
    if (to.file !== ABSENT) await removeEmptyAbove(place, path, emptyFrom);
    if (err instanceof SavePointRefused) throw err;
    throw new SavePointRefused(
      "not-written", `A file could not be written, so everything was left as it was: ${reasonOf(err)}.`, [path], err,
    );
  }
}

/** The whole index, as text to compare. */
const readIndexText = async (root: string): Promise<string> => (await readList(root, ["ls-files", "-v", "-s", "-z"])).join("\0");

/** Give the files of `moves` their index entries in one go. `expected` is the index everything was decided by. */
async function swapIndex({ projectDir, root }: Place, dir: string, moves: readonly Move[], expected: string): Promise<void> {
  if (moves.length === 0) return;
  await withScratchIndex(projectDir, async ({ index, realIndex, env }) => {
    if (existsSync(realIndex)) await copyFile(realIndex, index);
    await putEntries(dir, root, moves.map(({ path, to, objects }) => ({
      file: { path, ...(to.flag ? { flag: to.flag } : {}), ...(objects ? { objects } : {}) }, index: to.index,
    })), env);
    // The way git takes the index for itself: whoever makes this file has it, and renaming it is the change.
    // A link, so that clearScratchLeftovers knows it for ours when this process is killed; a copy where the disk
    // has none.
    const lock = `${realIndex}.lock`;
    await link(index, lock).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "EEXIST") throw err;
      return copyFile(index, lock, constants.COPYFILE_EXCL);
    }).catch((err: NodeJS.ErrnoException) => {
      throw err.code === "EEXIST" ? gitBusy() : err;
    });
    try {
      if (await readIndexText(root) !== expected) {
        throw new SavePointRefused("changed-meanwhile", "Something was staged meanwhile, so everything was left as it was.");
      }
      await rename(lock, realIndex);
    } catch (err) {
      await rm(lock, { force: true });
      throw err;
    }
  });
}

export interface Walk {
  place: Place;
  /** The save point's folder. */
  dir: string;
  moves: readonly Move[];
  /** Folders that are empty in the state the walk goes to, and in the one it comes from. */
  emptyTo: readonly string[];
  emptyFrom: readonly string[];
  /** Whether an earlier walk was stopped, so a file may be in either state. */
  again: boolean;
  /** The refusal when files are in neither. */
  refuse: (paths: readonly string[]) => SavePointRefused;
  /** Called once nothing stands in the way, before the first change. */
  begin?: () => Promise<void>;
  /** Called once every file has moved, before the index is swapped. When it throws, all is undone. */
  moved?: () => Promise<void>;
}

export async function walk(
  { place, dir, moves, emptyTo, emptyFrom, again, refuse, begin, moved }: Walk, { beforeFile, beforeIndex }: WalkOptions,
): Promise<void> {
  const index = await readIndexText(place.root);
  const now = await statesNow(place, moves);
  const isKnown = (is: FileState, { from, to }: Move): boolean =>
    (sameFile(is, from) || (again && sameFile(is, to))) && (sameIndex(is, from) || (again && sameIndex(is, to)));
  const unknown = moves.filter((move) => !isKnown(now.get(move.path)!, move)).map(({ path }) => path);
  if (unknown.length > 0) throw refuse(unknown);
  // One that moved before an earlier walk was stopped stands where it goes, and is not in its own way.
  const differ = moves.filter((move) => !sameFile(now.get(move.path)!, move.to));
  await refuseInTheWay(place.root, differ);
  await begin?.();

  // First what goes away, so that a folder can take a file's place and a file a folder's.
  const [empty, wasEmpty] = [new Set(emptyTo), new Set(emptyFrom)];
  const isRemoval = ({ to }: Move): boolean => to.file === ABSENT;
  const done: Move[] = [];
  try {
    for (const move of [...differ.filter(isRemoval), ...differ.filter((one) => !isRemoval(one))]) {
      await beforeFile?.(move.path);
      await makeMove(place, move, empty, wasEmpty);
      done.push(move);
    }
    await moved?.();
    await beforeIndex?.();
    await swapIndex(place, dir, moves.filter((move) => !sameIndex(now.get(move.path)!, move.to)), index);
  } catch (err) {
    const stuck: string[] = [];
    for (const move of done.reverse()) {
      await makeMove(place, turned(move), wasEmpty, empty).catch(() => stuck.push(move.path));
    }
    if (stuck.length === 0) throw err;
    throw new SavePointRefused(
      "not-undone",
      `It did not work, and some files could not be put back. They are kept in the save point ${basename(dir)}: ${reasonOf(err)}.`,
      stuck, err,
    );
  }
}

/** Remove the half-written files a killed walk left beside `paths`. */
export async function clearBeside(root: string, paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    const start = basename(besidePrefix(path));
    for (const name of await readdir(dirname(join(root, path))).catch(() => [])) {
      const pid = name.startsWith(start) ? name.slice(start.length) : "";
      if (/^\d+$/.test(pid) && !isPidAlive(Number(pid))) await rm(join(dirname(join(root, path)), name), { force: true });
    }
  }
}

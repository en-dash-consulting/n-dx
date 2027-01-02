/**
 * The walk over the files of a stopped step, from the state they are in to the
 * one they go to, for setting it aside and for bringing it back (set-aside.ts).
 *
 * All or nothing: a file is looked at right before it is replaced, and the
 * index is swapped in one go at the end. Right before that everything is looked
 * at on the disk once more, whatever the walk did or thinks it did. Any failure
 * undoes what was done. A killed walk leaves each file in one of the two states,
 * so doing it again finishes it.
 *
 * @module hench/process/folder-walk
 */

import { constants, existsSync } from "node:fs";
import { chmod, copyFile, link, lstat, mkdir, readdir, rename, rm, rmdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { getCurrentHead } from "./exec.js";
import { asRefusal, reasonOf, SavePointRefused, withOutcome } from "./save-point-refusal.js";
import { placeIn, type FileState } from "./save-points.js";
import { copyIndex, withScratchIndex } from "./scratch-index.js";
import { ABSENT } from "./tree-files.js";
import { fold, hashRecorded, hashUnsaved, readList } from "./unsaved-files.js";
import { bareEntry, besideName, putEntries, putLeaf, readNow, WAITING } from "./unsaved-put-back.js";

export interface WalkOptions {
  /** Called before each file is looked at for the last time. For tests: to change one just then, or to stop there. */
  beforeFile?: (path: string) => void | Promise<void>;
  /** Called between the last look at a file and its replacement. For tests too. */
  beforeReplace?: (path: string) => void | Promise<void>;
  /** Called once every file has moved, before all is looked at again and git's index changes. For tests too. */
  beforeIndex?: () => void | Promise<void>;
}

/** Where the folder is, as everything below needs it. */
export interface Place {
  projectDir: string;
  root: string;
  trackMode: boolean;
  prefix: string;
}

export const placeOf = async (projectDir: string): Promise<Place> => ({ projectDir, ...await placeIn(projectDir) });

export const changedMeanwhile = (paths: readonly string[]): SavePointRefused => new SavePointRefused(
  "changed-meanwhile", "Some files changed while n-dx was working on them", paths,
);

export const gitBusy = (): SavePointRefused => new SavePointRefused(
  "git-busy", "Git is working in this folder, or a program that has ended left git's lock there", [], undefined,
  "Wait a moment, then try again. When no program uses git here any more, delete the file index.lock in git's folder.",
);

/** What git calls the state of the folder: a commit or something staged meanwhile changes it. */
export interface GitState {
  head: string | undefined;
  /** The whole index, as text to compare. */
  index: string;
}

const readEntryLines = (root: string, env?: NodeJS.ProcessEnv): Promise<string[]> => readList(root, ["ls-files", "-v", "-s", "-z"], env);

export const readGitState = async (root: string): Promise<GitState> => ({
  index: (await readEntryLines(root)).join("\0"),
  head: getCurrentHead(root) ?? undefined,
});

async function refuseGitMoved(root: string, was: GitState): Promise<void> {
  const is = await readGitState(root);
  if (is.head === was.head && is.index === was.index) return;
  throw new SavePointRefused("changed-meanwhile", "Something was committed or staged while n-dx was working");
}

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

/** Those of `moves` whose file is in the state they go to; with `orFrom` also in the one they come from. */
export async function movesStillAt(place: Place, moves: readonly Move[], orFrom: boolean): Promise<Move[]> {
  if (moves.length === 0) return [];
  const now = await statesNow(place, moves);
  const isAt = (is: FileState, state: FileState): boolean => sameFile(is, state) && sameIndex(is, state);
  return moves.filter(({ path, from, to }) => isAt(now.get(path)!, to) || (orFrom && isAt(now.get(path)!, from)));
}

/**
 * Whether a file is in the state it comes from; with `again` also in the one it
 * goes to, its content and its index entry each on its own.
 */
const isKnown = (is: FileState, { from, to }: Move, again: boolean): boolean => (sameFile(is, from) || (again && sameFile(is, to)))
  && (sameIndex(is, from) || (again && sameIndex(is, to)));

/** Those of `moves` a walk that was stopped can have left as they are now. The others somebody changed since. */
export async function movesHalfDone(place: Place, moves: readonly Move[]): Promise<Move[]> {
  const now = await statesNow(place, moves);
  return moves.filter((move) => isKnown(now.get(move.path)!, move, true));
}

/** Those of `states` that are not on the disk as they say. One that cannot be read is among them. */
export async function findOff({ root, trackMode }: Place, states: readonly FileState[]): Promise<string[]> {
  const off: string[] = [];
  for (const state of states) {
    const file = await hashRecorded(root, state, trackMode).catch(() => undefined);
    if (file !== state.file || (file !== ABSENT && await modeOf(join(root, state.path)) !== state.mode)) off.push(state.path);
  }
  return off;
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
  throw new SavePointRefused("in-the-way", "Other files are in the way", inTheWay, undefined, "Move them, then try again.");
}

/** Whether a file is as `state` says, with nothing by another case of its name in its place. */
async function isAt({ root, trackMode }: Place, state: FileState): Promise<boolean> {
  const path = join(root, state.path);
  if (state.file !== ABSENT) return await hashRecorded(root, state, trackMode) === state.file && await modeOf(path) === state.mode;
  const stands = await lstat(path).catch(() => undefined);
  return !stands || (stands.isDirectory() && await hashUnsaved(path, trackMode) === ABSENT);
}

/** What changes when somebody writes to the file at `absPath` or puts another in its place; `""` for none. */
const stampOf = (absPath: string): Promise<string> => lstat(absPath, { bigint: true })
  .then(({ dev, ino, size, mtimeNs, ctimeNs }) => [dev, ino, size, mtimeNs, ctimeNs].join(":"), () => "");

const foldersAbove = (path: string): string[] => path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));

/**
 * The folders the walk has to make again, with the permission bits `modes` has
 * for those that are not as usual. While it works in one it can open it.
 */
export class MadeFolders {
  private readonly made = new Set<string>();

  constructor(private readonly root: string) {}

  /** Make the folders above `path`. */
  async above(path: string, modes: Record<string, number>): Promise<void> {
    for (const folder of foldersAbove(path)) {
      const at = join(this.root, folder);
      if (await lstat(at).catch(() => undefined)) continue;
      const mode = modes[folder];
      await mkdir(at, mode === undefined ? {} : { mode: mode | 0o700 });
      if (mode !== undefined) await chmod(at, mode | 0o700);
      this.made.add(folder);
    }
  }

  /** Give them their own bits, once nothing more is written. `also` are folders an earlier walk may have made. */
  async finish(modes: Record<string, number>, also: readonly string[] = []): Promise<void> {
    for (const folder of [...new Set([...this.made, ...also])].sort((a, b) => b.length - a.length)) {
      const at = join(this.root, folder);
      const mode = modes[folder];
      const entry = await lstat(at).catch(() => undefined);
      if (mode !== undefined && entry?.isDirectory() && (entry.mode & 0o7777) !== mode) await chmod(at, mode);
    }
  }

  /** The other way round, before the walk is undone. */
  async open(): Promise<void> {
    for (const folder of [...this.made].sort((a, b) => a.length - b.length)) {
      const at = join(this.root, folder);
      const entry = await lstat(at).catch(() => undefined);
      if (entry?.isDirectory()) await chmod(at, (entry.mode & 0o7777) | 0o700);
    }
  }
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

/** A state all the files of a walk have together. */
export interface FolderState {
  /** Folders that are empty in it. */
  empty: readonly string[];
  /** Permission bits of the folders that have others than usual. */
  folderModes: Record<string, number>;
}

interface Making {
  place: Place;
  made: MadeFolders;
  /** The save point's folder, and its id. */
  dir: string;
  id: string;
  beforeReplace?: WalkOptions["beforeReplace"];
}

async function makeMove(
  { place, made, dir, id, beforeReplace }: Making, move: Move, fromState: FolderState, toState: FolderState,
): Promise<void> {
  const { path, from, to, sources } = move;
  const at = join(place.root, path);
  // Reading a large file takes seconds, in which somebody can write to a part that was read already.
  const check = async (): Promise<void> => {
    const stamp = await stampOf(at);
    if (!(await isAt(place, from))) throw changedMeanwhile([path]);
    await beforeReplace?.(path);
    if (await stampOf(at) !== stamp) throw changedMeanwhile([path]);
  };
  try {
    if (to.file === ABSENT) {
      await check();
      await rm(at);
      await removeEmptyAbove(place, path, new Set(toState.empty));
      return;
    }
    if ((await lstat(at).catch(() => undefined))?.isDirectory()) {
      await check();
      await removeEmptyTree(at);
    }
    await made.above(path, toState.folderModes);
    await putLeaf(join(sources.to, path), at, to.mode, { waiting: join(dir, WAITING), check, id });
  } catch (err) {
    if (to.file !== ABSENT) await removeEmptyAbove(place, path, new Set(fromState.empty));
    if (err instanceof SavePointRefused) throw err;
    throw new SavePointRefused("not-written", `A file could not be written: ${reasonOf(err)}`, [path], err);
  }
}

/**
 * Refuse when the index `env` names lost or changed an entry no move is about.
 * Git drops what is staged in a folder when a file takes its name, and the
 * other way round, and a staged version may be nowhere else.
 */
async function refuseDropped(root: string, moves: readonly Move[], was: GitState, env: NodeJS.ProcessEnv): Promise<void> {
  const moving = new Set(moves.map(({ path }) => path));
  const is = new Set(await readEntryLines(root, env));
  const dropped = was.index.split("\0").filter((line) => line !== "" && !is.has(line))
    .map((line) => line.slice(line.indexOf("\t") + 1)).filter((path) => !moving.has(path));
  if (dropped.length === 0) return;
  // Something somebody staged or unstaged meanwhile looks the same.
  await refuseGitMoved(root, was);
  throw new SavePointRefused(
    "in-the-way", "Git would drop what is staged for these files, because other files take their place", [...new Set(dropped)], undefined,
    "Commit them or unstage them, then try again.",
  );
}

/**
 * Give the files of `moves` their index entries in one go. `look` is asked by
 * the new index before it counts. Every one of them is set anew, also when it
 * stays the same: an entry remembers the size and times of the file it was made
 * of, and git would call another one changed.
 */
async function swapIndex(
  { projectDir, root }: Place, dir: string, moves: readonly Move[], was: GitState, look: (env: NodeJS.ProcessEnv) => Promise<void>,
): Promise<void> {
  await withScratchIndex(projectDir, async ({ index, realIndex, env }) => {
    if (existsSync(realIndex)) await copyIndex(realIndex, index);
    await putEntries(dir, root, moves.map(({ path, to, objects }) => ({
      file: { path, ...(to.flag ? { flag: to.flag } : {}), ...(objects ? { objects } : {}) }, index: to.index,
    })), env);
    await refuseDropped(root, moves, was, env);
    await look(env);
    // Git writes no index when there was none and no entry to set, and then there is none to swap.
    if (!existsSync(index)) return refuseGitMoved(root, was);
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
      // Now that git can commit and stage nothing more.
      await refuseGitMoved(root, was);
      await rename(lock, realIndex);
    } catch (err) {
      await rm(lock, { force: true });
      throw err;
    }
  });
}

/** A file that is gone and could not be put back, and whether the save point holds it. */
export interface LostFile {
  path: string;
  isHeld: boolean;
}

export interface Walk {
  place: Place;
  /** The save point's folder, and its id. */
  dir: string;
  id: string;
  moves: readonly Move[];
  /** The states the walk comes from and goes to. */
  from: FolderState;
  to: FolderState;
  /** What git said when everything was decided. */
  git: GitState;
  /** Whether an earlier walk was stopped, so a file may be in either state. */
  again: boolean;
  /** Added to every refusal: what is known of the folder besides this walk. */
  besides: string;
  /** The refusal when files are in neither. */
  refuse: (paths: readonly string[]) => SavePointRefused;
  /** Called once nothing stands in the way, before the first change. */
  begin?: () => Promise<void>;
  /**
   * Called once every file has moved and nothing is final, with the index as it
   * will be. It reads the disk. When it throws, all is undone.
   */
  look: (env: NodeJS.ProcessEnv) => Promise<void>;
  /** Called after undoing: put back what is gone that no move is about, and give what could not be. */
  mend?: () => Promise<LostFile[]>;
  /** What to do when all was undone but for files somebody changed after they had moved. */
  onward: string;
}

export const UNTOUCHED = ", so nothing was changed.";

export async function walk(
  { place, dir, id, moves, from, to, git, again, besides, refuse, begin, look, mend, onward }: Walk,
  { beforeFile, beforeReplace, beforeIndex }: WalkOptions,
): Promise<void> {
  let differ: Move[];
  try {
    const now = await statesNow(place, moves);
    const unknown = moves.filter((move) => !isKnown(now.get(move.path)!, move, again)).map(({ path }) => path);
    if (unknown.length > 0) throw refuse(unknown);
    // One that moved before an earlier walk was stopped stands where it goes, and is not in its own way.
    differ = moves.filter((move) => !sameFile(now.get(move.path)!, move.to));
    await refuseInTheWay(place.root, differ);
    await begin?.();
  } catch (err) {
    throw withOutcome(err, UNTOUCHED + besides);
  }

  // First what goes away, so that a folder can take a file's place and a file a folder's.
  const isRemoval = (move: Move): boolean => move.to.file === ABSENT;
  const isPresent = (move: Move): boolean => !isRemoval(move);
  const made = new MadeFolders(place.root);
  const making: Making = { place, made, dir, id };
  const done: Move[] = [];
  try {
    for (const move of [...differ.filter(isRemoval), ...differ.filter(isPresent)]) {
      await beforeFile?.(move.path);
      await makeMove({ ...making, beforeReplace }, move, from, to);
      done.push(move);
    }
    await made.finish(to.folderModes, again ? moves.filter(isPresent).flatMap(({ path }) => foldersAbove(path)) : []);
    await beforeIndex?.();
    await swapIndex(place, dir, moves, git, async (env) => {
      await refuseGitMoved(place.root, git);
      const off = await findOff(place, moves.map((move) => move.to));
      if (off.length > 0) throw changedMeanwhile(off);
      await look(env);
    });
  } catch (err) {
    await made.open();
    // What could not be put back is found by looking, below.
    for (const move of done.reverse()) await makeMove(making, turned(move), to, from).catch(() => undefined);
    await made.finish(from.folderModes);
    const off = await findOff(place, done.map((move) => move.from));
    const lost = await mend?.() ?? [];
    const stuck = [...off, ...lost.map(({ path }) => path)];
    if (stuck.length === 0) throw withOutcome(err, `, so everything was put back as it was.${besides}`);
    const reason = reasonOf(asRefusal(err));
    // Neither what the walk made of them nor what they were: somebody has written to them since.
    const isOff = new Set(off);
    const theirs = await findOff(place, done.filter((move) => isOff.has(move.path)).map((move) => move.to));
    if (theirs.length === stuck.length) {
      throw new SavePointRefused(
        "changed-meanwhile",
        `${reason}. The files named here were changed after n-dx had moved them, and stay as they are now. Everything else was put back `
          + `as it was.${besides} What n-dx had moved is in the save point ${id}. ${onward}`,
        stuck, err,
      );
    }
    const notHeld = lost.filter(({ isHeld }) => !isHeld).map(({ path }) => path);
    throw new SavePointRefused(
      "not-undone",
      `${reason}. Some files could not be put back as they were. n-dx still has a copy of each in its save points`
        + `${notHeld.length > 0 ? `, except of ${notHeld.join(", ")}` : ""}.`
        + `${theirs.length > 0 ? ` Somebody changed these meanwhile, and they stay as they are now: ${theirs.join(", ")}.` : ""}`,
      stuck, err,
    );
  }
}

/** Remove the half-written file a killed walk of the save point `id` left beside one of `paths`. */
export async function clearBeside(root: string, paths: readonly string[], id: string): Promise<void> {
  for (const beside of new Set(paths.map((path) => besideName(join(root, path), id)))) {
    await rm(beside, { force: true }).catch((err: NodeJS.ErrnoException) => {
      // Below a file, where the step had a folder or the other way round, there is nothing.
      if (err.code !== "ENOTDIR") throw err;
    });
  }
}

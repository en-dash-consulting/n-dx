/**
 * Setting aside what a stopped step left unsaved, and bringing it back.
 *
 * Which changes are the step's cannot be read from its record, since commands
 * change files too. So every file that had nothing unsaved at the save point
 * from before the step and has now is the step's. All of it goes into a second
 * save point first; then each file goes back to what git has, written by git.
 * A person's own unsaved file is never touched: when one is different now,
 * nothing is done.
 *
 * Both ways are the same walk over the same files, from one state to the other,
 * all or nothing. A file is looked at right before it is replaced, and the
 * index is swapped in one go at the end. Any failure undoes what was done. A
 * killed walk leaves each file in one of the two states, so doing it again
 * finishes it.
 *
 * @module hench/process/set-aside
 */

import { randomUUID } from "node:crypto";
import { constants, existsSync } from "node:fs";
import { chmod, copyFile, link, lstat, mkdir, readdir, rename, rm, rmdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { matchesProjectPath, repoRelativePrefix } from "../store/artifacts.js";
import { stateDirNameUnder } from "../store/paths.js";
import { execStdout } from "./exec.js";
import { execCheckedGit, NO_HOOKS } from "./git-mutation.js";
import { operationName } from "./git-operation.js";
import { isPidAlive } from "./run-liveness.js";
import {
  aloneInFolder, asRefusal, findSavePoint, plainMode, readFolder, readSavePoints, reasonOf, SavePointRefused, savePointsDir,
  type AsidePoint, type BeforePoint, type FileState, type FolderFacts, type FolderNow,
} from "./save-points.js";
import { clearScratchLeftovers, realIndexPath, withScratchIndex } from "./scratch-index.js";
import { ABSENT, readTreeFacts } from "./tree-files.js";
import { createIn, dirIn, gitDirOf, originOf, writeCopies, writeList, type CopiedFile } from "./unsaved-copy.js";
import {
  fold, hashFile, hashRecorded, hashUnsaved, LIST_BUFFER, listDirtyEntries, readCommitEntries, readIndexEntries, readList, type RecordedEntry,
} from "./unsaved-files.js";
import { wasIgnored } from "./unsaved-ignored.js";
import { bareEntry, besidePrefix, entryBack, putEntries, putLeaf, readCopyStates, readHead, readNow } from "./unsaved-put-back.js";

const GIT_TIMEOUT = 120_000;
/** What the build records in the plan is not the step's to take back. */
const PLAN_DIRS = (["legacy", "ndx"] as const).map((mode) => `${stateDirNameUnder("rex", mode)}/`);

export interface WalkOptions {
  /** Called before each file is looked at for the last time. For tests: to change one just then, or to stop there. */
  beforeFile?: (path: string) => void | Promise<void>;
}

export interface SetAsideOptions extends WalkOptions {
  /** The stopped run, and the files its record names, repository-relative. */
  run?: { id: string; named: readonly string[] };
}

/** Where the folder is, as everything below needs it. */
interface Place {
  projectDir: string;
  root: string;
  trackMode: boolean;
  prefix: string;
}

async function placeOf(projectDir: string): Promise<Place> {
  const { root, trackMode } = await readTreeFacts(projectDir);
  return { projectDir, root, trackMode, prefix: await repoRelativePrefix(projectDir) };
}

const changedMeanwhile = (paths: readonly string[]): SavePointRefused => new SavePointRefused(
  "changed-meanwhile", "Some files changed while n-dx was working on them, so everything was left as it was.", paths,
);

const gitBusy = (): SavePointRefused => new SavePointRefused(
  "git-busy", "Git is working in this folder, or was stopped while it did. Wait until it has finished, then try again.",
);

/** Run `act` when nothing else works in this folder, git included, and keep a second one of ours out. */
async function alone<T>(projectDir: string, act: () => Promise<T>): Promise<T> {
  return aloneInFolder(projectDir, async () => {
    const operation = await operationName(projectDir);
    if (operation) {
      throw new SavePointRefused(
        "git-busy", `Git is in the middle of a ${operation} in this folder. Finish it or cancel it, then try again.`,
      );
    }
    // Among them the index lock of a walk that was killed.
    await clearScratchLeftovers(projectDir);
    if (existsSync(`${await realIndexPath(projectDir)}.lock`)) throw gitBusy();
    return act();
  });
}

// ---------------------------------------------------------------------------
// The walk from one state to the other
// ---------------------------------------------------------------------------

interface Move {
  path: string;
  from: FileState;
  to: FileState;
  /** Folder in the save point that holds the file as in `from`, and as in `to`. */
  sources: { from: string; to: string };
  objects?: string[];
}

const turned = (move: Move): Move =>
  ({ ...move, from: move.to, to: move.from, sources: { from: move.sources.to, to: move.sources.from } });

const sameFile = (a: FileState, b: FileState): boolean => a.file === b.file && a.mode === b.mode;
const sameIndex = (a: FileState, b: FileState): boolean => bareEntry(a.index) === bareEntry(b.index) && a.flag === b.flag;

async function modeOf(absPath: string): Promise<number | null> {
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

/** What stands where files have to go and does not go away on the walk. */
async function findInTheWay(root: string, moves: ReadonlyArray<{ path: string; from: Pick<FileState, "file">; to: Pick<FileState, "file"> }>): Promise<string[]> {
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
    if (stands?.isDirectory()) for (const inside of await filesIn(root, path)) if (!goes.has(inside)) inTheWay.add(inside);
    // It was found missing, so this is one by the same name in another case.
    if (stands && !stands.isDirectory() && from.file === ABSENT && !goesFolded.has(fold(path))) inTheWay.add(path);
  }
  return [...inTheWay];
}

async function refuseInTheWay(...args: Parameters<typeof findInTheWay>): Promise<void> {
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
  for (const entry of await readdir(absPath, { withFileTypes: true })) if (entry.isDirectory()) await removeEmptyTree(join(absPath, entry.name));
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
    throw new SavePointRefused("not-written", `A file could not be written, so everything was left as it was: ${reasonOf(err)}.`, [path], err);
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
    // A link, so that clearScratchLeftovers knows it for ours when this process is killed; a copy where the disk has none.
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

interface Walk {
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

async function walk({ place, dir, moves, emptyTo, emptyFrom, again, refuse, begin, moved }: Walk,{ beforeFile }: WalkOptions): Promise<void> {
  const index = await readIndexText(place.root);
  const now = await statesNow(place, moves);
  const isKnown = (is: FileState, { from, to }: Move): boolean =>
    (sameFile(is, from) || (again && sameFile(is, to))) && (sameIndex(is, from) || (again && sameIndex(is, to)));
  const unknown = moves.filter((move) => !isKnown(now.get(move.path)!, move)).map(({ path }) => path);
  if (unknown.length > 0) throw refuse(unknown);
  await refuseInTheWay(place.root, moves);
  await begin?.();

  // First what goes away, so that a folder can take a file's place and a file a folder's.
  const differ = moves.filter((move) => !sameFile(now.get(move.path)!, move.to));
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
    await swapIndex(place, dir, moves.filter((move) => !sameIndex(now.get(move.path)!, move.to)), index);
  } catch (err) {
    const stuck: string[] = [];
    for (const move of done.reverse()) await makeMove(place, turned(move), wasEmpty, empty).catch(() => stuck.push(move.path));
    if (stuck.length === 0) throw err;
    throw new SavePointRefused(
      "not-undone",
      `It did not work, and some files could not be put back. They are kept in the save point ${basename(dir)}: ${reasonOf(err)}.`,
      stuck, err,
    );
  }
}

// ---------------------------------------------------------------------------
// The save point of what a step left
// ---------------------------------------------------------------------------

/** Files of an aside that it no longer holds as they were. */
async function findDamaged(dir: string, { files, left }: AsidePoint): Promise<string[]> {
  // Without the execute bit: whether git tracks it is a setting, and the mode is in the list.
  const holds = async (path: string, file: string): Promise<boolean> =>
    file === ABSENT || await hashFile(path, false).catch(() => "") === file.replace(/\+x$/, "");
  const damaged = new Set<string>();
  for (const { path, file, objects = [] } of files) {
    if (!(await holds(join(dir, "files", path), file))) damaged.add(path);
    for (const id of objects) {
      const again = await execCheckedGit(dir, ["hash-object", "--no-filters", "--", join(dir, "index", id)], GIT_TIMEOUT, {
        ...process.env, GIT_DIR: dirname(dirname(dirname(dir))),
      }, { hooksPath: NO_HOOKS }).then(({ stdout }) => stdout.trim(), () => "");
      if (again !== id) damaged.add(path);
    }
  }
  for (const { path, file } of left) if (!(await holds(join(dir, "left", path), file))) damaged.add(path);
  return [...damaged];
}

/** Every file of an aside that is the step's, as a move from how the step left it to how setting aside does. */
function movesOf(dir: string, aside: AsidePoint, committed: ReadonlyMap<string, string>): Move[] {
  const files = new Map(aside.files.map((file) => [file.path, file]));
  return aside.left.map((to): Move => {
    const { path, file, mode, flag, objects } = files.get(to.path)!;
    const from: FileState = { path, file, mode, index: entryBack(files.get(path)!, committed), ...(flag ? { flag } : {}) };
    return { path, from, to, sources: { from: join(dir, "files"), to: join(dir, "left") }, ...(objects ? { objects } : {}) };
  });
}

/** Whether a file that had nothing unsaved before the step was there. */
const wasThere = (before: BeforePoint, committed: ReadonlyMap<string, string>, path: string): boolean =>
  committed.has(path) && before.marked[path]?.there !== false;

/**
 * Settings with which git runs its filters in the folder `NDX_TOP` names, as it
 * does when that is its work tree, and fails when one of them does.
 */
async function filtersAtTop(projectDir: string): Promise<string[]> {
  const listed = await execStdout("git", ["config", "-z", "--get-regexp", "^filter\\..*\\.(smudge|process)$"], { cwd: projectDir, timeout: GIT_TIMEOUT });
  const commands = new Map<string, string>();
  for (const line of listed.split("\0").filter(Boolean)) {
    const [key, ...command] = line.split("\n");
    commands.set(key!, command.join("\n"));
  }
  return [...commands].filter(([, command]) => command !== "").flatMap(([key, command]) => [
    "-c", `${key}=cd "$NDX_TOP" && unset GIT_WORK_TREE && ${command}`, "-c", `${key.replace(/\w+$/, "required")}=true`,
  ]);
}

/** Write git's copy of the step's files to `<dir>/left/`, and say what each file goes back to. */
async function writeLeft(
  { projectDir, root, trackMode, prefix }: Place, dir: string, before: BeforePoint, steps: readonly RecordedEntry[], committed: ReadonlyMap<string, string>,
): Promise<FileState[]> {
  const left = join(dir, "left");
  await mkdir(left);
  await withScratchIndex(projectDir, async ({ index, realIndex, env, noHooks }) => {
    if (existsSync(realIndex)) await copyFile(realIndex, index);
    // Attributes that may be unsaved: the person's own, and those of the folders above the project, which no save point lists.
    const attributes = before.files.filter(({ path, kind }) => basename(path) === ".gitattributes" && kind === "file").map(({ path }) => path);
    for (let at = prefix; at !== "" && at !== ".";) {
      at = dirname(at);
      const path = at === "." ? ".gitattributes" : `${at}/.gitattributes`;
      if ((await lstat(join(root, path)).catch(() => undefined))?.isFile()) attributes.push(path);
    }
    // Without marks: git writes no file it was told is not there. Attributes go by the folder only when the index has none.
    await putEntries(dir, root, [
      ...steps.map(({ path }) => ({ file: { path }, index: committed.get(path) ?? "" })), ...attributes.map((path) => ({ file: { path }, index: "" })),
    ], env);
    for (const path of attributes) {
      await mkdir(dirname(join(left, path)), { recursive: true });
      await copyFile(join(root, path), join(left, path));
    }
    await execCheckedGit(left, [...await filtersAtTop(projectDir), "checkout-index", "-f", "-z", "--stdin"], GIT_TIMEOUT, {
      ...env, GIT_DIR: await gitDirOf(projectDir), GIT_WORK_TREE: left, NDX_TOP: root,
    }, { hooksPath: noHooks, maxBuffer: LIST_BUFFER, input: steps.filter(({ path }) => wasThere(before, committed, path)).map(({ path }) => `${path}\0`).join("") });
    for (const path of attributes) await rm(join(left, path));
  });

  const states: FileState[] = [];
  for (const { path } of steps) {
    const entry = committed.get(path) ?? "";
    const flag = entry === "" ? undefined : before.marked[path]?.flag;
    const state = { path, index: entry, ...(flag ? { flag } : {}) };
    if (!wasThere(before, committed, path)) {
      states.push({ ...state, file: ABSENT, mode: null });
      continue;
    }
    const written = join(left, path);
    const isFile = (await lstat(written)).isFile();
    const mode = isFile ? before.modes[path] ?? plainMode(before.plainModes, entry) : null;
    if (mode !== null) await chmod(written, mode);
    states.push({ ...state, file: await hashFile(written, trackMode), mode: isFile ? await modeOf(written) : null });
  }
  return states;
}

/** Repositories inside this one that are not as they were at the save point. */
async function changedRepositories(
  { root, trackMode }: Place, before: BeforePoint, now: FolderNow, committed: ReadonlyMap<string, string>,
): Promise<string[]> {
  const was = new Map(before.repositories.map((one) => [one.path, one]));
  const is = new Map(now.facts.repositories.map((one) => [one.path, one]));
  const tracked = await readIndexEntries(root);
  const changed = [...is.keys()].filter((path) => !was.has(path));
  for (const { path, file, index, staged } of was.values()) {
    const entry = tracked.get(path)?.index ?? "";
    // One that was not staged has the entry of whatever commit the folder is at.
    const sameEntry = entry === (staged ? index : committed.get(path) ?? "");
    if (!sameEntry || (is.get(path)?.file ?? await hashUnsaved(join(root, path), trackMode)) !== file) changed.push(path);
  }
  return changed;
}

/** Files git calls unchanged that are not as they were: permission bits, marks, and marked files that came or went. */
async function changedUnseen(
  { root, trackMode }: Place, before: BeforePoint, now: FolderNow, skip: (path: string) => boolean,
): Promise<RecordedEntry[]> {
  const is = now.facts;
  const paths = new Set([before.modes, is.modes, before.marked, is.marked].flatMap(Object.keys));
  const differs = (path: string): boolean => before.modes[path] !== is.modes[path]
    || before.marked[path]?.flag !== is.marked[path]?.flag || before.marked[path]?.there !== is.marked[path]?.there;
  const candidates = [...paths].filter((path) => !skip(path) && differs(path));
  if (candidates.length === 0) return [];
  const tracked = await readIndexEntries(root);
  const old = await readCommitEntries(root, before.head);
  const changed: RecordedEntry[] = [];
  for (const path of candidates) {
    const entry = tracked.get(path);
    // One a commit since added, removed or gave another mode is as that commit has it.
    if (!entry || old.get(path)?.slice(0, 6) !== entry.index.slice(0, 6)) continue;
    changed.push({
      path, file: await hashUnsaved(join(root, path), trackMode), index: entry.index, ...(entry.flag ? { flag: entry.flag } : {}),
      staged: false, unstaged: true,
    });
  }
  return changed;
}

const ignoredIn = ({ ignored }: FolderFacts): Parameters<typeof wasIgnored>[0] =>
  ({ files: new Map(ignored.files.map((path) => [path, ""])), folders: ignored.folders });

/**
 * Refuse when files that only the step's own ignore rules hid are new files now
 * that those rules are gone. `now` is the folder as the step left it. They are
 * not copied, as nothing git ignores is. Those in `moving` are, and the index
 * may lack them until it is swapped.
 */
async function refuseUnhidden({ projectDir, prefix }: Place, before: BeforePoint, now: FolderNow, moving: ReadonlySet<string>): Promise<void> {
  const [was, is] = [ignoredIn(before), ignoredIn(now.facts)];
  const isHidden = (path: string): boolean => wasIgnored(is, path) && !wasIgnored(was, path);
  if (![...is.files.keys(), ...is.folders].some(isHidden)) return;
  const own = new Set([...before.files, ...before.repositories].map(({ path }) => path));
  const shown = (await listDirtyEntries(projectDir)).map(({ path, index }) => (index === "" ? path : ""))
    .filter((path) => path !== "" && isHidden(path) && !own.has(path) && !moving.has(path) && !matchesProjectPath(path, PLAN_DIRS, prefix));
  if (shown.length === 0) return;
  throw new SavePointRefused(
    "in-the-way",
    "The step made git ignore these files, so n-dx keeps no copy of them, and they would stay behind as new files. Everything was left as it was. Move or delete them, then try again.",
    shown,
  );
}

/** The step's files. Throws when a file of the person's or a repository is not as it was. */
async function findStepFiles(
  place: Place, before: BeforePoint, now: FolderNow, committed: ReadonlyMap<string, string>,
): Promise<RecordedEntry[]> {
  const isPlan = (path: string): boolean => matchesProjectPath(path, PLAN_DIRS, place.prefix);
  const theirs = before.files.filter(({ path }) => !isPlan(path));
  const states = await readCopyStates(place.projectDir, theirs);
  const differ = states.filter((state) => state.file !== "same" || state.index !== "same").map(({ path }) => path);
  const ignored = ignoredIn(before);
  const own = new Set(theirs.map(({ path }) => path));
  const steps = now.entries.filter(({ path }) => !own.has(path) && !isPlan(path));
  // No copy was made of a file git ignored, so nobody can say what it held.
  const taken = steps.filter(({ path }) => wasIgnored(ignored, path)).map(({ path }) => path);
  if (differ.length + taken.length > 0) {
    throw new SavePointRefused(
      "files-differ",
      "These files were yours and unsaved before the step, and they are different now. n-dx can't tell who changed them, so nothing was changed.",
      [...differ, ...taken],
    );
  }
  const repositories = await changedRepositories(place, before, now, committed);
  if (repositories.length > 0) {
    throw new SavePointRefused(
      "repository-changed",
      "A git repository inside the project changed during the step. n-dx keeps no copy of those, so nothing was changed.", repositories,
    );
  }
  const listed = new Set(now.entries.map(({ path }) => path));
  return [...steps, ...await changedUnseen(place, before, now, (path) => listed.has(path) || own.has(path) || isPlan(path))];
}

/** Remove the half-written files a killed walk left beside `paths`. */
async function clearBeside(root: string, paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    const start = basename(besidePrefix(path));
    for (const name of await readdir(dirname(join(root, path))).catch(() => [])) {
      const pid = name.startsWith(start) ? name.slice(start.length) : "";
      if (/^\d+$/.test(pid) && !isPidAlive(Number(pid))) await rm(join(dirname(join(root, path)), name), { force: true });
    }
  }
}

/**
 * Set aside what a step left unsaved since the save point `id`. Null when that
 * is nothing. Throws a {@link SavePointRefused} with everything as it was.
 */
export async function setAside(projectDir: string, id: string, options: SetAsideOptions = {}): Promise<AsidePoint | null> {
  const before = await findSavePoint(projectDir, id);
  if (before.kind !== "before") {
    throw new SavePointRefused("not-found", "This save point holds a step that was set aside. Name the one from before the step.");
  }
  return alone(projectDir, async () => {
    const place = await placeOf(projectDir);
    const points = savePointsDir(projectDir);
    const stopped = (await readSavePoints(projectDir))
      .filter((point): point is AsidePoint => point.kind === "aside" && point.before === id && !point.finished).at(-1);
    if (stopped) await clearBeside(place.root, stopped.left.map(({ path }) => path));

    const committed = await readHead(place.root);
    // What a stopped one goes back to is of the commit it was made at, and would undo a newer one.
    const newer = (stopped?.left ?? []).filter(({ path, index }) => index !== (committed.get(path) ?? "")).map(({ path }) => path);
    if (newer.length > 0) {
      throw new SavePointRefused(
        "changed-meanwhile",
        "These files were committed after setting the step aside was stopped, so nothing was changed. Bring the step back, then set it aside again.",
        newer,
      );
    }
    const now = await readFolder(projectDir, points, before);
    const steps = await findStepFiles(place, before, now, committed);
    if (!stopped && steps.length === 0) return null;
    // Before the second save point, which is then not made for nothing.
    await refuseInTheWay(place.root, stopped ? [] : steps.map(({ path, file }) => (
      { path, from: { file }, to: { file: wasThere(before, committed, path) ? "" : ABSENT } }
    )));

    const aside = stopped ?? await saveStep(place, before, now, steps, committed, options.run);
    const dir = dirIn(points, aside.id);
    const damaged = await findDamaged(dir, aside);
    if (damaged.length > 0) throw copyDamaged(damaged);

    const known = new Set(aside.left.map(({ path }) => path));
    const since = steps.map(({ path }) => path).filter((path) => !known.has(path));
    const refuse = (paths: readonly string[]): SavePointRefused => changedMeanwhile([...paths, ...since]);
    const moves = movesOf(dir, aside, committed);
    try {
      await walk({
        place, dir, moves, emptyTo: aside.emptyBefore, emptyFrom: aside.emptyFolders, again: stopped !== undefined, refuse,
        begin: async () => { if (since.length > 0) throw refuse([]); },
        moved: () => refuseUnhidden(place, before, now, known),
      }, options);
    } catch (err) {
      // When all of it is undone the next try starts afresh. A killed one that is refused can still be finished.
      if (!stopped && asRefusal(err).code !== "not-undone") await writeList(dir, { ...aside, finished: true, undone: true });
      throw err;
    }
    const finished: AsidePoint = { ...aside, finished: true };
    await writeList(dir, finished);
    return finished;
  });
}

const copyDamaged = (paths: readonly string[]): SavePointRefused =>
  new SavePointRefused("copy-damaged", "The save point no longer holds these files as they were, so nothing was changed.", paths);

/** Make the second save point: the folder as the step left it, and what each of the step's files goes back to. */
async function saveStep(
  place: Place, before: BeforePoint, now: FolderNow, steps: readonly RecordedEntry[], committed: ReadonlyMap<string, string>,
  run: SetAsideOptions["run"],
): Promise<AsidePoint> {
  const id = randomUUID();
  const named = new Set(run?.named);
  const listed = new Set(now.entries.map(({ path }) => path));
  return createIn(savePointsDir(place.projectDir), id, async (dir): Promise<AsidePoint> => {
    const all = [...now.entries, ...steps.filter(({ path }) => !listed.has(path))];
    const files: CopiedFile[] = await writeCopies(place.projectDir, dir, all);
    const left = (await writeLeft(place, dir, before, steps, committed)).sort((a, b) => (a.path < b.path ? -1 : 1));
    return {
      ...await originOf(place.projectDir), ...now.facts, id, kind: "aside", request: before.request, before: before.id, ...(run ? { run: run.id } : {}),
      files, left, unnamed: left.map(({ path }) => path).filter((path) => !named.has(path)), emptyBefore: before.emptyFolders, finished: false,
    };
  });
}

/**
 * Put what was set aside in the folder again, unsaved, as it was. Throws a
 * {@link SavePointRefused} with everything as it was when one of the files is
 * no longer as setting aside left it.
 */
export async function bringBack(projectDir: string, id: string, options: WalkOptions = {}): Promise<AsidePoint> {
  const aside = await findSavePoint(projectDir, id);
  if (aside.kind !== "aside") {
    throw new SavePointRefused("not-found", "This save point is from before a build. Only a step that was set aside can be brought back.");
  }
  return alone(projectDir, async () => {
    const place = await placeOf(projectDir);
    const dir = dirIn(savePointsDir(projectDir), id);
    const damaged = await findDamaged(dir, aside);
    if (damaged.length > 0) throw copyDamaged(damaged);
    const { bringing, ...rest } = aside;
    // Set aside only in part, or put back at once: the files may be here already.
    const again = bringing === true || !aside.finished || aside.undone === true;
    if (again) await clearBeside(place.root, aside.left.map(({ path }) => path));
    try {
      await walk({
        place, dir, moves: movesOf(dir, aside, await readHead(place.root)).map(turned),
        emptyTo: aside.emptyFolders, emptyFrom: aside.emptyBefore, again,
        refuse: (paths) => new SavePointRefused(
          "files-differ", "These files changed since the step was set aside, so nothing was brought back.", paths,
        ),
        begin: () => writeList(dir, { ...aside, bringing: true }),
      }, options);
    } catch (err) {
      if (!again && asRefusal(err).code !== "not-undone") await writeList(dir, rest);
      throw err;
    }
    const brought: AsidePoint = { ...rest, finished: true, ...(aside.finished ? {} : { undone: true }) };
    await writeList(dir, brought);
    return brought;
  });
}

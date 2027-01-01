/**
 * Save points: a copy of the folder's unsaved files before a build, and of what
 * a stopped step left when it is set aside (set-aside.ts). At
 * `<git common dir>/ndx/save-points/<id>/`, in the form of unsaved-copy.ts:
 * plain files, readable by their owner only, and never git objects under a ref,
 * which a mirror push or a bundle would take along.
 *
 * Making one changes nothing in the folder, the index or any ref. Ignored files
 * are not in it, because they can hold passwords; their names are. A repository
 * inside this one is not either, since it can be very large: a hash of its
 * state is, so that a change is seen.
 *
 * Beside the files the list says what git does not and what setting a step
 * aside has to put back: unusual permission bits, files git was told not to
 * look at, folders that were empty, and names the disk spells another way. What
 * is unsaved is asked afresh (fresh-status.ts), so a difference git hides is in
 * it too.
 *
 * @module hench/process/save-points
 */

import { randomUUID } from "node:crypto";
import { lstatSync, type Stats } from "node:fs";
import { lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { getGitCommonDir } from "../prd/llm-gateway.js";
import type { UnsavedFile } from "../schema/index.js";
import { knownRepoPrefix } from "../store/artifacts.js";
import { buildRunsIn } from "./checkout-builds.js";
import { getCurrentHead } from "./exec.js";
import { listAfresh } from "./fresh-status.js";
import { readSpelling } from "./path-spelling.js";
import { isPidAlive } from "./run-liveness.js";
import { ABSENT, readTreeFacts } from "./tree-files.js";
import {
  clearUnfinishedIn, createIn, gitDirOf, isOfWorktree, originOf, readLists, removeIn, UnsavedCopyError, worktreeDirName, worktreeOf,
  writeCopies, type CopiedFile, type CopyOrigin, type Worktree,
} from "./unsaved-copy.js";
import {
  hashUnsaved, isInnerRepository, readIndexEntries, readList, recordUnsavedEntries, unsavedRepositories,
  UnsavedFilesUnreadableError, type IndexEntry, type RecordedEntry,
} from "./unsaved-files.js";
import { leaveOutIgnored, readIgnored, wasIgnored } from "./unsaved-ignored.js";

/** Save points from before a build that are kept, over every request and worktree. */
const MOST_BEFORE = 20;

/** A repository inside this one: a submodule with something unsaved, or a folder git does not track. */
export interface InnerRepository extends Pick<UnsavedFile, "path" | "file" | "index"> {
  staged: boolean;
}

/**
 * A list keyed by path. It has no prototype, which would answer for a file
 * called `constructor`, and take what is noted for one called `__proto__`.
 */
const keyedByPath = <T>(from: Record<string, T> = {}): Record<string, T> => Object.assign(Object.create(null) as Record<string, T>, from);

/** What `git status` does not say about the folder. Paths are repository-relative. */
export interface FolderFacts {
  repositories: InnerRepository[];
  /** Permission bits git gives a file, a program and a folder here. */
  plainModes: { file: number; program: number; folder: number };
  /** Files that are as git has them but for their permission bits. */
  modes: Record<string, number>;
  /** Files git was told not to look at: the letter of `git ls-files -v`, and whether the file is there. */
  marked: Record<string, { flag: string; there: boolean }>;
  /** Folders with nothing in them. */
  emptyFolders: string[];
  /** Permission bits of the folders that have others than git gives them. */
  folderModes: Record<string, number>;
  /** Unsaved files and repositories by another spelling on the disk than git's: the disk's. */
  spelled: Record<string, string>;
  /** Names only. */
  ignored: { files: string[]; folders: string[] };
}

/** One file and its index entry. */
export interface FileState {
  path: string;
  /** Hash of the file, `ABSENT` for none. */
  file: string;
  /** Permission bits; null for a link and for none. */
  mode: number | null;
  /** Its index entry, `""` for none. */
  index: string;
  flag?: string;
}

/** `objects` are those of its entry that the save point holds. */
export interface RestagedFile extends FileState {
  objects?: string[];
}

interface SavePointBase extends CopyOrigin, FolderFacts {
  id: string;
  /** The project's folder in the repository, with a slash at the end; `""` when it is the repository's. */
  project: string;
  /** The request it is for. */
  request: string;
  /** Every unsaved file of the project. */
  files: CopiedFile[];
}

export interface BeforePoint extends SavePointBase {
  kind: "before";
}

/** What a stopped step left. `files` holds the whole folder; `left` is the step's part of it. */
export interface AsidePoint extends SavePointBase {
  kind: "aside";
  /** Id of the save point from before the step. */
  before: string;
  run?: string;
  /** What each of the step's files was left as. The files themselves are under `left/`. */
  left: FileState[];
  /** Those of them the run's own record does not name. */
  unnamed: string[];
  /** Files of the person's whose index entries the step changed, and nothing else: as they go back to. */
  restaged: RestagedFile[];
  /** Folders that were empty before the step, and those with other permission bits than usual. */
  emptyBefore: string[];
  foldersBefore: Record<string, number>;
  /** False while the step is being set aside, also after a process that did so was killed. */
  finished: boolean;
  /** It could not be set aside, and everything was put back. */
  undone?: boolean;
  /** It is being brought back, also after a process that did so was killed. */
  bringing?: boolean;
  /** It was brought back. */
  brought?: boolean;
}

export type SavePoint = BeforePoint | AsidePoint;

export type RefusalCode =
  | "usage" | "needs-yes" | "not-found" | "other-folder" | "no-repository" | "build-running" | "git-busy"
  | "unreadable" | "not-saved" | "files-differ" | "repository-changed" | "in-the-way" | "changed-meanwhile" | "half-done"
  | "not-set-up" | "copy-damaged" | "not-written" | "not-undone" | "not-noted" | "failed";

/**
 * Nothing was done, or all of it was undone but for what somebody changed
 * meanwhile, unless the code is `not-undone` or `not-noted` (all of it was
 * done). The message is a sentence for people, and
 * `advice` what they can do; {@link withOutcome} puts the two together with what became of the folder.
 */
export class SavePointRefused extends Error {
  constructor(
    readonly code: RefusalCode, message: string, readonly files: readonly string[] = [], cause?: unknown, readonly advice = "",
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "SavePointRefused";
  }
}

/** Any error as a refusal that also says what became of the folder. Say there only what was looked at. */
export function withOutcome(err: unknown, outcome: string, code?: RefusalCode): SavePointRefused {
  const { message, files, advice, ...refusal } = asRefusal(err);
  return new SavePointRefused(code ?? refusal.code, `${message.replace(/\.$/, "")}${outcome}${advice && ` ${advice}`}`, files, err);
}

export const reasonOf = (err: unknown): string => (err instanceof Error ? err.message : String(err)).trim().replace(/\.$/, "");

const cannotRead = (paths: readonly string[], cause: unknown): SavePointRefused =>
  new SavePointRefused("unreadable", "Some files or folders can't be read.", paths, cause);

/** Any error of the functions here as a refusal. */
export function asRefusal(err: unknown): SavePointRefused {
  if (err instanceof SavePointRefused) return err;
  if (err instanceof UnsavedFilesUnreadableError) return cannotRead(err.paths, err);
  if (err instanceof UnsavedCopyError) {
    if (err.cause instanceof SavePointRefused) return err.cause;
    if (err.cause instanceof UnsavedFilesUnreadableError) return cannotRead(err.paths.length > 0 ? err.paths : err.cause.paths, err);
    return new SavePointRefused("not-saved", `The save point could not be made: ${reasonOf(err)}.`, err.paths, err);
  }
  return new SavePointRefused("failed", `It did not work: ${reasonOf(err)}.`, [], err);
}

/** Where the save points of this repository are. */
export function savePointsDir(projectDir: string): string {
  const common = getGitCommonDir(projectDir);
  if (!common) throw new SavePointRefused("no-repository", "This folder is not in a git repository, so it has no save points.");
  return join(common, "ndx", "save-points");
}

/**
 * Where the project is in its repository. Refuses when git does not say: every
 * file of the repository would count as the project's.
 */
export async function placeIn(projectDir: string): Promise<{ root: string; trackMode: boolean; prefix: string }> {
  const { root, trackMode, inRepository } = await readTreeFacts(projectDir);
  const prefix = await knownRepoPrefix(projectDir);
  if (inRepository && prefix !== undefined) return { root, trackMode, prefix };
  throw new SavePointRefused("failed", "Git did not say where this folder is in its repository.", [], undefined, "Try again.");
}

/** Refuse while a build runs in this copy of the repository: it changes files, and is held to what others were. */
export async function refuseDuringBuild(projectDir: string): Promise<void> {
  if (!(await buildRunsIn(projectDir))) return;
  throw new SavePointRefused("build-running", "A build is running in this folder. Wait until it has ended, then try again.");
}

const IN_USE = "n-dx is already working on the files of this folder or on copies of them. Wait until that has ended, then try again.";
/** How long a lock may be there before its process has written its id into it. */
const LOCK_GRACE_MS = 5_000;

/** Named without the worktree's mark: only one worktree has the name at a time, and a build that looks for it makes no mark. */
const lockOf = (projectDir: string, worktree: string): string =>
  join(savePointsDir(projectDir), `.lock-${worktree.split("/").slice(0, 2).join("-") || "main"}`);

const lockHere = async (projectDir: string): Promise<string> => lockOf(projectDir, worktreeDirName(await gitDirOf(projectDir)));

/** Whether the process that made `lock` still runs. */
async function isHeld(lock: string): Promise<boolean> {
  const pid = await readFile(lock, "utf-8").catch(() => undefined);
  if (pid === "") return lstat(lock).then(({ mtimeMs }) => Date.now() - mtimeMs < LOCK_GRACE_MS, () => false);
  return isPidAlive(Number(pid ?? ""));
}

/**
 * Make the file `lock`, or refuse. Only who holds the lock on it removes one a
 * dead process left, after looking again: two could find the same dead one, and
 * the later would remove the lock the earlier just made.
 */
async function takeLock(lock: string): Promise<void> {
  const take = async (): Promise<boolean> => {
    try {
      await writeFile(lock, String(process.pid), { flag: "wx", mode: 0o600 });
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw err;
    }
  };
  const inUse = (): SavePointRefused => new SavePointRefused("build-running", IN_USE);
  if (await take()) return;
  if (await isHeld(lock)) throw inUse();
  const removal = `${lock}.old`;
  await takeLock(removal);
  try {
    if (await isHeld(lock)) throw inUse();
    await rm(lock, { force: true });
    if (!(await take())) throw inUse();
  } finally {
    await rm(removal, { force: true });
  }
}

/**
 * Run `act` with no build in any project of this copy of the repository and
 * nothing else of ours at work in it, or on the save points of `worktree`.
 */
export async function aloneInFolder<T>(projectDir: string, act: () => Promise<T>, worktree?: string): Promise<T> {
  const lock = worktree === undefined ? await lockHere(projectDir) : lockOf(projectDir, worktree);
  await mkdir(savePointsDir(projectDir), { recursive: true, mode: 0o700 })
    .catch((err: unknown) => { throw new UnsavedCopyError([], err); });
  await takeLock(lock);
  try {
    // After taking the lock: a build looks for it once it has its own, so one of the two always sees the other.
    await refuseDuringBuild(projectDir);
    return await act();
  } finally {
    await rm(lock, { force: true });
  }
}

/** Why no build can start in this folder now, or undefined. To be asked once the build has its own lock. */
export async function savePointWorkRefusal(projectDir: string): Promise<string | undefined> {
  if (!getGitCommonDir(projectDir)) return undefined;
  return await isHeld(await lockHere(projectDir)) ? IN_USE : undefined;
}

/** Permission bits a new file and a new program get here, by trying it in `dir`. */
async function readPlainModes(dir: string): Promise<FolderFacts["plainModes"]> {
  const path = join(dir, ".mode");
  const tried = async (make: () => Promise<unknown>): Promise<number> => {
    await make();
    const got = (await lstat(path)).mode & 0o7777;
    await rm(path, { recursive: true });
    return got;
  };
  return {
    file: await tried(() => writeFile(path, "", { mode: 0o666 })),
    program: await tried(() => writeFile(path, "", { mode: 0o777 })),
    folder: await tried(() => mkdir(path)),
  };
}

/** The permission bits git gives a file with this index entry. */
export const plainMode = (modes: FolderFacts["plainModes"], index: string): number =>
  (index.startsWith("100755 ") ? modes.program : modes.file);

/** `lstat`, or undefined when there is nothing, also when a folder above is a file now. */
function lookAt(absPath: string): Stats | undefined {
  try {
    return lstatSync(absPath, { throwIfNoEntry: false });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOTDIR") return undefined;
    throw err;
  }
}

/** Folders with nothing in them, those in `skip` not looked into. */
async function findEmptyFolders(projectDir: string, root: string, skip: ReadonlySet<string>): Promise<string[]> {
  const listed = await readList(projectDir, ["ls-files", "--others", "--directory", "--exclude-standard", "--full-name", "-z"]);
  const empty: string[] = [];
  const look = async (path: string): Promise<void> => {
    if (skip.has(path)) return;
    const inside = await readdir(join(root, path), { withFileTypes: true });
    if (inside.length === 0) empty.push(path);
    for (const entry of inside) if (entry.isDirectory()) await look(`${path}/${entry.name}`);
  };
  for (const path of listed) if (path.endsWith("/")) await look(path.slice(0, -1));
  return empty;
}

/** The folders above `paths` that are in the project and have other permission bits than usual. */
function readFolderModes(root: string, prefix: string, paths: Iterable<string>, plain: number): Record<string, number> {
  const modes = keyedByPath<number>();
  const seen = new Set<string>();
  for (const path of paths) {
    for (let at = dirname(path); at !== "." && `${at}/` !== prefix && !seen.has(at); at = dirname(at)) {
      seen.add(at);
      const entry = lookAt(join(root, at));
      if (entry?.isDirectory() && (entry.mode & 0o7777) !== plain) modes[at] = entry.mode & 0o7777;
    }
  }
  return modes;
}

/** Those of `paths` the disk spells another way, with how it does. */
async function readSpelled(root: string, paths: readonly string[]): Promise<Record<string, string>> {
  const spellingOf = readSpelling(root);
  const spelled = keyedByPath<string>();
  for (const path of paths) {
    const name = await spellingOf(path);
    if (name !== undefined && name !== path) spelled[path] = name;
  }
  return spelled;
}

export const ignoredIn = ({ ignored }: Pick<FolderFacts, "ignored">): Parameters<typeof wasIgnored>[0] =>
  ({ files: new Map(ignored.files.map((path) => [path, ""])), folders: ignored.folders });

/** The folder as it is now. */
export interface FolderNow {
  /** Its unsaved files, repositories left out. */
  entries: RecordedEntry[];
  /** Every entry of the index it was asked by. */
  tracked: Map<string, IndexEntry>;
  facts: FolderFacts;
}

/**
 * Read the project's folder, and change nothing in it. `dir` is a folder of
 * ours to write in. A file git ignored at `earlier` and still does not track is
 * left out, also when `.gitignore` changed since; an ignore file that is new
 * since then and ignored, as one with only `*` ignores itself, is not, unless
 * all else in its folder is ignored too, as in the caches of pytest and others.
 * `env` can name another index than the real one.
 */
export async function readFolder(
  projectDir: string, dir: string, earlier?: BeforePoint, env?: NodeJS.ProcessEnv,
): Promise<FolderNow> {
  const { root, trackMode, prefix } = await placeIn(projectDir);
  const tracked = await readIndexEntries(root, env);
  const before = earlier && ignoredIn(earlier);
  const isOurs = (path: string): boolean => path.startsWith(prefix) && !(before && !tracked.has(path) && wasIgnored(before, path));

  const listed = await listAfresh({ projectDir, root, prefix, dir, ...(env ? { env } : {}) });
  const recorded = await leaveOutIgnored(root, await recordUnsavedEntries(projectDir, isOurs, { listed, ...(env ? { env } : {}) }), env);
  const byPath = new Map(recorded.map((entry) => [entry.path, entry]));
  const repositories: InnerRepository[] = [];
  for (const path of await unsavedRepositories(projectDir, recorded, env)) {
    if (!path.startsWith(prefix)) continue;
    const entry = byPath.get(path);
    const file = entry && isInnerRepository(entry) ? entry.file : await hashUnsaved(join(root, path), trackMode);
    repositories.push({ path, file, index: tracked.get(path)?.index ?? "", staged: entry?.staged ?? false });
  }
  const inner = new Set(repositories.map(({ path }) => path));

  const plainModes = earlier?.plainModes ?? await readPlainModes(dir);
  const modes: FolderFacts["modes"] = keyedByPath();
  const marked: FolderFacts["marked"] = keyedByPath();
  for (const [path, { index, flag }] of tracked) {
    if (!path.startsWith(prefix) || index.startsWith("160000 ")) continue;
    // Not awaited: this is every file of the project.
    const entry = lookAt(join(root, path));
    if (flag) marked[path] = { flag, there: entry !== undefined };
    if (!entry?.isFile() || byPath.has(path)) continue;
    const mode = entry.mode & 0o7777;
    if (mode !== plainMode(plainModes, index)) modes[path] = mode;
  }

  const ignored = await readIgnored(projectDir, (path) => !path.startsWith(prefix));
  const skip = new Set([...inner, ...ignored.folders.map((path) => path.slice(0, -1))]);
  const entries = recorded.filter(({ path }) => !inner.has(path));
  if (earlier && before) {
    const seen = [...tracked.keys(), ...byPath.keys(), ...earlier.files.map((file) => file.path), ...earlier.emptyFolders];
    for (const path of ignored.files.keys()) {
      if (basename(path) !== ".gitignore" || tracked.has(path) || wasIgnored(before, path)) continue;
      const folder = path.slice(0, -".gitignore".length);
      if (folder !== prefix && !seen.some((one) => `${one}/`.startsWith(folder))) continue;
      entries.push({ path, file: await hashUnsaved(join(root, path), trackMode), index: "", staged: false, unstaged: true });
    }
  }
  const there = entries.filter(({ file }) => file !== ABSENT);
  return {
    entries,
    tracked,
    facts: {
      repositories, plainModes, modes, marked,
      emptyFolders: await findEmptyFolders(projectDir, root, skip),
      folderModes: readFolderModes(root, prefix, [...tracked.keys(), ...there.map(({ path }) => path)], plainModes.folder),
      spelled: await readSpelled(root, [...there, ...repositories].map(({ path }) => path)),
      ignored: { files: [...ignored.files.keys()], folders: ignored.folders },
    },
  };
}

/** Every save point of this repository, oldest first. */
export async function readSavePoints(projectDir: string): Promise<SavePoint[]> {
  const points = (await readLists<SavePoint>(savePointsDir(projectDir))).map((point): SavePoint => ({
    ...point,
    modes: keyedByPath(point.modes), marked: keyedByPath(point.marked),
    folderModes: keyedByPath(point.folderModes), spelled: keyedByPath(point.spelled),
    ...(point.kind === "aside" ? { foldersBefore: keyedByPath(point.foldersBefore) } : {}),
  }));
  return points.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** Whether a save point is of this worktree and of this project folder in it. */
export const isOfFolder = (point: SavePoint, here: Worktree, project: string): boolean =>
  isOfWorktree(point, here) && point.project === project;

/** The project folder a save point is of, absolute. */
export const projectFolderOf = ({ folder, project = "" }: Pick<SavePoint, "folder"> & { project?: string }): string =>
  join(folder, project).replace(/(?<=.)[/\\]$/, "");

/** A step that was set aside or brought back only in part: which files are its own can't be told from the folder. */
export const isHalfDone = (point: SavePoint): point is AsidePoint => point.kind === "aside" && (!point.finished || point.bringing === true);

export const halfDone = ({ id, before }: AsidePoint): SavePointRefused => new SavePointRefused(
  "half-done", `Another step, in the save point ${id}, was set aside or brought back only in part`, [], undefined,
  `Bring that step back, or set it aside again by the save point ${before}. Then try again.`,
);

/** The save point `id`, made for this project folder. */
export async function findSavePoint(projectDir: string, id: string): Promise<SavePoint> {
  const point = (await readSavePoints(projectDir)).find((candidate) => candidate.id === id);
  if (!point) throw new SavePointRefused("not-found", "There is no such save point. It may have been deleted.");
  if (!isOfFolder(point, await worktreeOf(projectDir), (await placeIn(projectDir)).prefix)) {
    // One without a project folder is from an n-dx that did not say which.
    throw new SavePointRefused("other-folder", point.project === undefined
      ? "This save point does not say which project folder it is of, so nothing was changed."
      : `This save point is of another folder: ${projectFolderOf(point)}. Nothing was changed.`);
  }
  return point;
}

/** Delete the oldest save points from before a build. One from before a step that is set aside stays as long as that does. */
async function keepNewest(projectDir: string): Promise<void> {
  const points = await readSavePoints(projectDir);
  const needed = new Set(points.flatMap((point) => (point.kind === "aside" ? [point.before] : [])));
  const before = points.filter((point) => point.kind === "before");
  for (const { id } of before.slice(0, -MOST_BEFORE)) if (!needed.has(id)) await removeIn(savePointsDir(projectDir), id);
}

/** Make a save point for `request`. */
export async function makeSavePoint(projectDir: string, request: string): Promise<BeforePoint> {
  return aloneInFolder(projectDir, async () => {
    const points = savePointsDir(projectDir);
    const [here, project] = [await worktreeOf(projectDir), (await placeIn(projectDir)).prefix];
    const half = (await readSavePoints(projectDir)).filter((point) => isOfFolder(point, here, project)).find(isHalfDone);
    // Its half would count as the person's, and the next step could not be told from it.
    if (half) throw withOutcome(halfDone(half), ", so no save point was made.");
    await clearUnfinishedIn(points);
    const id = randomUUID();
    const point = await createIn(points, id, async (dir): Promise<BeforePoint> => {
      const origin = await originOf(projectDir);
      const { entries, facts } = await readFolder(projectDir, dir);
      const files = await writeCopies(projectDir, dir, entries);
      if ((getCurrentHead(projectDir) ?? undefined) !== origin.head) throw new Error("the project moved to another commit meanwhile");
      return { ...origin, id, kind: "before", project, request, files, ...facts };
    });
    await keepNewest(projectDir);
    return point;
  });
}

/** Delete a save point, of whichever worktree. */
export async function deleteSavePoint(projectDir: string, id: string): Promise<void> {
  const point = (await readSavePoints(projectDir)).find((candidate) => candidate.id === id);
  if (!point) throw new SavePointRefused("not-found", "There is no such save point. It may have been deleted.");
  await aloneInFolder(projectDir, () => removeIn(savePointsDir(projectDir), id), point.worktree);
}

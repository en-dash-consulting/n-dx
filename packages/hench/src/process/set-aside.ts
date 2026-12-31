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
 * Both ways are the same walk over the same files (folder-walk.ts), all or
 * nothing. The second save point is made in step-copy.ts.
 *
 * @module hench/process/set-aside
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { matchesProjectPath } from "../store/artifacts.js";
import { stateDirNameUnder } from "../store/paths.js";
import {
  changedMeanwhile, clearBeside, gitBusy, placeOf, refuseInTheWay, turned, walk, type Place, type WalkOptions,
} from "./folder-walk.js";
import { operationName } from "./git-operation.js";
import {
  aloneInFolder, asRefusal, findSavePoint, readFolder, readSavePoints, SavePointRefused, savePointsDir,
  type AsidePoint, type BeforePoint, type FolderFacts, type FolderNow,
} from "./save-points.js";
import { clearScratchLeftovers, realIndexPath } from "./scratch-index.js";
import { findDamaged, movesOf, saveStep, wasThere, type StoppedRun } from "./step-copy.js";
import { ABSENT } from "./tree-files.js";
import { dirIn, writeList } from "./unsaved-copy.js";
import { hashUnsaved, listDirtyEntries, readCommitEntries, readIndexEntries, type RecordedEntry } from "./unsaved-files.js";
import { wasIgnored } from "./unsaved-ignored.js";
import { readCopyStates, readHead } from "./unsaved-put-back.js";

/** What the build records in the plan is not the step's to take back. */
const PLAN_DIRS = (["legacy", "ndx"] as const).map((mode) => `${stateDirNameUnder("rex", mode)}/`);

export interface SetAsideOptions extends WalkOptions {
  run?: StoppedRun;
}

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
 * may lack them until it is swapped. A folder of them is named, not all in it:
 * `node_modules` holds tens of thousands.
 */
async function refuseUnhidden(
  { projectDir, prefix }: Place, before: BeforePoint, now: FolderNow, moving: ReadonlySet<string>,
): Promise<void> {
  const [was, is] = [ignoredIn(before), ignoredIn(now.facts)];
  const isHidden = (path: string): boolean => wasIgnored(is, path) && !wasIgnored(was, path);
  if (![...is.files.keys(), ...is.folders].some(isHidden)) return;
  const own = new Set([...before.files, ...before.repositories].map(({ path }) => path));
  const isTheirs = (path: string): boolean => own.has(path) || moving.has(path) || matchesProjectPath(path, PLAN_DIRS, prefix);
  const shown = (await listDirtyEntries(projectDir)).filter(({ path, index }) => index === "" && isHidden(path) && !isTheirs(path))
    .map(({ path }) => is.folders.find((folder) => path.startsWith(folder)) ?? path);
  if (shown.length === 0) return;
  throw new SavePointRefused(
    "in-the-way",
    "The step made git ignore these files, so n-dx keeps no copy of them, and they would stay behind as new files. "
      + "Everything was left as it was. Move or delete them, then try again.",
    [...new Set(shown)],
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
      "These files were yours and unsaved before the step, and they are different now. "
        + "n-dx can't tell who changed them, so nothing was changed.",
      [...differ, ...taken],
    );
  }
  const repositories = await changedRepositories(place, before, now, committed);
  if (repositories.length > 0) {
    throw new SavePointRefused(
      "repository-changed",
      "A git repository inside the project changed during the step. n-dx keeps no copy of those, so nothing was changed.",
      repositories,
    );
  }
  const listed = new Set(now.entries.map(({ path }) => path));
  return [...steps, ...await changedUnseen(place, before, now, (path) => listed.has(path) || own.has(path) || isPlan(path))];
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
        "These files were committed after setting the step aside was stopped, so nothing was changed. "
          + "Bring the step back, then set it aside again.",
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

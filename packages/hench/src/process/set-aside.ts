/**
 * Setting aside what a stopped step left unsaved, and bringing it back.
 *
 * Which changes are the step's cannot be read from its record, since commands
 * change files too. So every file that had nothing unsaved at the save point
 * from before the step and has now is the step's. All of it goes into a second
 * save point first; then each file goes back to what git has, written by git.
 * A person's own unsaved file is never touched: when one is different now,
 * nothing is done. Only its index entry goes back when the step staged it as it was.
 *
 * Both ways are the same walk over the same files (folder-walk.ts), all or
 * nothing. The second save point is made in step-copy.ts.
 *
 * That it worked is said only after looking: `findStepFiles` is asked before
 * anything moves and again when everything has, by the index as it will be, and
 * then has to find nothing. It reads the disk, so it also holds for what nobody
 * thought of.
 *
 * @module hench/process/set-aside
 */

import { existsSync } from "node:fs";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { matchesProjectPath } from "../store/artifacts.js";
import { stateDirNameUnder } from "../store/paths.js";
import { warn } from "../types/output.js";
import {
  changedMeanwhile, clearBeside, findOff, gitBusy, MadeFolders, modeOf, movesHalfDone, movesStillAt, placeOf, readGitState,
  refuseInTheWay, turned, UNTOUCHED, walk, type LostFile, type Place, type WalkOptions,
} from "./folder-walk.js";
import { operationName } from "./git-operation.js";
import { readSpelling, sharedNames } from "./path-spelling.js";
import { asRefusal, reasonOf, SavePointRefused, withOutcome } from "./save-point-refusal.js";
import {
  aloneInFolder, findSavePoint, halfDone, ignoredIn, isHalfDone, isOfFolder, readFolder, readSavePoints, savePointsDir, type AsidePoint,
  type BeforePoint, type FileState, type FolderNow,
} from "./save-points.js";
import { clearScratchLeftovers, realIndexPath } from "./scratch-index.js";
import { findDamaged, movesOf, saveStep, wasThere, type StepFiles, type StoppedRun } from "./step-copy.js";
import { ABSENT } from "./tree-files.js";
import { dirIn, worktreeOf, writeList, type CopiedFile } from "./unsaved-copy.js";
import {
  fold, hashFile, hashRecorded, hashUnsaved, readCommitEntries, recordUnsavedEntries, type RecordedEntry,
} from "./unsaved-files.js";
import { leaveOutIgnored, wasIgnored } from "./unsaved-ignored.js";
import { bareEntry, putLeaf, readHead, sameEntry, WAITING } from "./unsaved-put-back.js";

/** What the build records in the plan is not the step's to take back. */
const PLAN_DIRS = (["legacy", "ndx"] as const).map((mode) => `${stateDirNameUnder("rex", mode)}/`);

/** Said beside every refusal when it is so. */
const UNFINISHED = " An earlier try was stopped before it had finished, and that is still so.";

/** What makes room for a file of the step's where somebody has changed it. */
const SETTLE = "The step can come back once they are as setting it aside left them: keep a copy of your changes elsewhere and undo them, "
  + "then try again.";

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
    if (existsSync(`${await realIndexPath(projectDir)}.lock`)) throw withOutcome(gitBusy(), UNTOUCHED);
    return act();
  });
}

/** Repositories inside this one that are not as they were at the save point. */
async function changedRepositories(
  { root, trackMode }: Place, before: BeforePoint, now: FolderNow, committed: ReadonlyMap<string, string>,
): Promise<string[]> {
  const was = new Map(before.repositories.map((one) => [one.path, one]));
  const is = new Map(now.facts.repositories.map((one) => [one.path, one]));
  const spellingOf = readSpelling(root);
  const changed = [...is.keys()].filter((path) => !was.has(path));
  for (const { path, file, index, staged } of was.values()) {
    const entry = now.tracked.get(path)?.index ?? "";
    // One that was not staged has the entry of whatever commit the folder is at.
    const sameEntry = entry === (staged ? index : committed.get(path) ?? "");
    const sameName = file === ABSENT || await spellingOf(path) === (before.spelled[path] ?? path);
    if (!sameEntry || !sameName || (is.get(path)?.file ?? await hashUnsaved(join(root, path), trackMode)) !== file) changed.push(path);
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
  const old = await readCommitEntries(root, before.head);
  const changed: RecordedEntry[] = [];
  for (const path of candidates) {
    const entry = now.tracked.get(path);
    // One a commit since added, removed or gave another mode is as that commit has it.
    if (!entry || old.get(path)?.slice(0, 6) !== entry.index.slice(0, 6)) continue;
    changed.push({
      path, file: await hashUnsaved(join(root, path), trackMode), index: entry.index, ...(entry.flag ? { flag: entry.flag } : {}),
      staged: false, unstaged: true,
    });
  }
  return changed;
}

/** The person's unsaved files at the save point, less what is of the plan. */
const theirsIn = ({ prefix }: Place, before: BeforePoint): CopiedFile[] =>
  before.files.filter(({ path }) => !matchesProjectPath(path, PLAN_DIRS, prefix));

/** Whether files of a save point are on the disk as it has them: name, kind, content and permission bits. */
function readerOfTheirs(
  { root, trackMode }: Place, before: BeforePoint, listed: ReadonlyMap<string, RecordedEntry>,
): (file: CopiedFile) => Promise<boolean> {
  const spellingOf = readSpelling(root);
  return async (recorded) => {
    const { path, file, mode } = recorded;
    if (listed.get(path)?.file !== file && await hashRecorded(root, recorded, trackMode) !== file) return false;
    if (file === ABSENT) return true;
    return await modeOf(join(root, path)) === mode && await spellingOf(path) === (before.spelled[path] ?? path);
  };
}

const differFrom = (files: readonly string[]): SavePointRefused => new SavePointRefused(
  "files-differ",
  "These files were yours and unsaved before the step, and they are different now. Your versions from before the step are still in the "
    + "save point. n-dx can't tell who changed them",
  files,
);

/**
 * What of the folder is the step's. Throws when a file of the person's or a
 * repository is not as it was. An index entry of theirs that holds what the file
 * does is the step's: it staged the file, as `git add -A` does.
 */
async function findStepFiles(
  place: Place, before: BeforePoint, now: FolderNow, committed: ReadonlyMap<string, string>,
): Promise<StepFiles> {
  const { root, prefix } = place;
  const isPlan = (path: string): boolean => matchesProjectPath(path, PLAN_DIRS, prefix);
  const theirs = theirsIn(place, before);
  const listed = new Map(now.entries.map((entry) => [entry.path, entry]));
  const isAsRecorded = readerOfTheirs(place, before, listed);
  let old: ReadonlyMap<string, string> | undefined;
  const differ: string[] = [];
  const restage: RecordedEntry[] = [];
  // No copy was made of a file git ignored, so nobody can say what it held.
  const taken = theirs.filter(({ path, ignored }) => ignored && now.tracked.has(path)).map(({ path }) => path);
  for (const file of theirs) {
    const { path } = file;
    if (taken.includes(path)) continue;
    const entry = listed.get(path);
    const { index = "", flag } = now.tracked.get(path) ?? {};
    const is = { index: entry?.index ?? index, ...(flag ? { flag } : {}) };
    if (!(await isAsRecorded(file))) differ.push(path);
    else if (!sameEntry(file, is, committed)) {
      old ??= await readCommitEntries(root, before.head);
      // Committed since, whole and as it is here: what was staged of it before is settled by that.
      const isCommitted = !entry && old.get(path) !== committed.get(path) && bareEntry(is.index) === bareEntry(committed.get(path) ?? "");
      if (isCommitted && flag === file.flag) continue;
      // One that was committed since has another past to go back to than the save point knows.
      if (entry?.unstaged || flag !== file.flag || old.get(path) !== committed.get(path)) differ.push(path);
      else restage.push(entry ?? { path, file: file.file, ...is, staged: false, unstaged: false });
    }
  }
  const ignored = ignoredIn(before);
  const own = new Set(theirs.map(({ path }) => path));
  const steps = now.entries.filter(({ path }) => !own.has(path) && !isPlan(path));
  taken.push(...steps.filter(({ path }) => wasIgnored(ignored, path)).map(({ path }) => path));
  if (differ.length > 0) throw differFrom([...differ, ...taken]);
  if (taken.length > 0) {
    throw new SavePointRefused(
      "files-differ", "Git ignored these files before the step and follows them now. n-dx keeps no copy of ignored files", taken,
    );
  }
  const repositories = await changedRepositories(place, before, now, committed);
  if (repositories.length > 0) {
    throw new SavePointRefused(
      "repository-changed", "A git repository inside the project changed during the step. n-dx keeps no copy of those", repositories,
    );
  }
  // Removing one name of a file removes it by its other name too.
  const names = new Set(steps.map(({ path }) => fold(path)));
  const there = new Set([...now.tracked.keys(), ...listed.keys()].filter((path) => names.has(fold(path))));
  for (const { path, file } of now.entries) if (file === ABSENT) there.delete(path);
  const shared = await sharedNames(root, there);
  if (shared.length > 0) {
    throw new SavePointRefused(
      "files-differ", "These are two names of one file on this disk, and git takes them for two files", shared,
    );
  }
  steps.push(...await changedUnseen(place, before, now, (path) => listed.has(path) || own.has(path) || isPlan(path)));
  return { steps, restage };
}

/** Refuse when git ignores a file of the person's by now and did not before: the next save point would not hold it. */
function refuseIgnored(place: Place, before: BeforePoint, now: FolderNow): void {
  const known = ignoredIn(before);
  const listed = new Set(now.entries.map(({ path }) => path));
  const ignored = theirsIn(place, before).filter(({ path, file }) => file !== ABSENT && !listed.has(path) && !now.tracked.has(path)
    && !wasIgnored(known, path)).map(({ path }) => path);
  if (ignored.length === 0) return;
  throw new SavePointRefused("files-differ", "Git ignores these files of yours since the step, so no save point would hold them", ignored);
}

/**
 * The look at the folder once every file has moved: it has exactly the unsaved
 * files it had at the save point. `env` names the index as it will be.
 */
async function lookAgain(
  place: Place, before: BeforePoint, aside: AsidePoint, committed: ReadonlyMap<string, string>, env: NodeJS.ProcessEnv,
): Promise<void> {
  const now = await readFolder(place.projectDir, savePointsDir(place.projectDir), before, env);
  const { steps, restage } = await findStepFiles(place, before, now, committed);
  refuseIgnored(place, before, now);
  const more = [...steps, ...restage].map(({ path }) => path);
  if (more.length === 0) return;
  // Files only the step's own ignore rules hid. They are not copied, as nothing git ignores is. A folder of them is
  // named, not all in it: `node_modules` holds tens of thousands.
  const hidden = ignoredIn(aside);
  const shown = more.filter((path) => wasIgnored(hidden, path));
  if (shown.length > 0) {
    throw new SavePointRefused(
      "in-the-way",
      "The step made git ignore these files, so n-dx keeps no copy of them, and they would stay behind as new files",
      [...new Set(shown.map((path) => hidden.folders.find((folder) => path.startsWith(folder)) ?? path))],
      undefined, "Move or delete them, then try again.",
    );
  }
  throw new SavePointRefused(
    "files-differ",
    "With the step taken out git would show these files as changed, and before the step it did not. Somebody may have changed them just "
      + "now, or the step changed how git reads them", more, undefined, "Try again. If it says the same, look at these files first.",
  );
}

/**
 * Put those of `files`, the person's, that are gone in the folder again, from
 * the save point in `dir`, and name those that could not be.
 */
async function mendTheirs(
  { root, trackMode }: Place, files: ReadonlyArray<Pick<FileState, "path" | "file" | "mode">>, dir: string,
  folderModes: Record<string, number>,
): Promise<LostFile[]> {
  const made = new MadeFolders(root);
  const lost: LostFile[] = [];
  for (const { path, file, mode } of files) {
    const [at, held] = [join(root, path), join(dir, "files", path)];
    const isGone = (): Promise<boolean> => lstat(at).then(() => false, () => true);
    if (file === ABSENT || !(await isGone())) continue;
    let isHeld = false;
    try {
      isHeld = await hashFile(held, trackMode) === file;
      if (!isHeld) throw new Error("the save point does not hold it as it was");
      await made.above(path, folderModes);
      const check = async (): Promise<void> => { if (!(await isGone())) throw changedMeanwhile([path]); };
      await putLeaf(held, at, mode, { waiting: join(dir, WAITING), check });
    } catch (err) {
      warn(`n-dx could not put ${path} back: ${reasonOf(err)}`);
      lost.push({ path, isHeld });
    }
  }
  await made.finish(folderModes);
  return lost;
}

/** Give what `act` does before anything is changed; its errors say that nothing was. */
async function untouched<T>(besides: string, act: () => Promise<T>): Promise<T> {
  try {
    return await act();
  } catch (err) {
    throw withOutcome(err, UNTOUCHED + besides);
  }
}

/** Write the list of a save point once all it is about is done. */
async function note(dir: string, aside: AsidePoint, done: string): Promise<AsidePoint> {
  await writeList(dir, aside).catch((err: unknown) => {
    throw new SavePointRefused("not-noted", `${done}, but n-dx could not note that: ${reasonOf(err)}. Do it again to finish it.`, [], err);
  });
  return aside;
}

async function refuseDamaged(dir: string, aside: AsidePoint): Promise<void> {
  const damaged = await findDamaged(dir, aside);
  if (damaged.length > 0) throw new SavePointRefused("copy-damaged", "The save point no longer holds these files as they were", damaged);
}

/** Files of `aside` that have another version in the newest commit than when it was made. */
async function committedSince({ root }: Place, aside: AsidePoint, committed: ReadonlyMap<string, string>): Promise<string[]> {
  const then = await readCommitEntries(root, aside.head);
  return [...aside.left, ...aside.restaged].map(({ path }) => path).filter((path) => then.get(path) !== committed.get(path));
}

/**
 * Set aside what a step left unsaved since the save point `id`. Null when that
 * is nothing; when it was set aside already, that save point. Throws a
 * {@link SavePointRefused} with everything as it was.
 */
export async function setAside(projectDir: string, id: string, options: SetAsideOptions = {}): Promise<AsidePoint | null> {
  const before = await findSavePoint(projectDir, id);
  if (before.kind !== "before") {
    throw new SavePointRefused("not-found", "This save point holds a step that was set aside. Name the one from before the step.");
  }
  return alone(projectDir, async () => {
    const place = await placeOf(projectDir);
    const git = await readGitState(place.root);
    const points = savePointsDir(projectDir);
    const here = await worktreeOf(projectDir);
    const ofFolder = (await readSavePoints(projectDir))
      .filter((point): point is AsidePoint => point.kind === "aside" && isOfFolder(point, here, before.project));
    // One that was being brought back is half in the folder too, and goes out by the same save point.
    const half = ofFolder.filter(isHalfDone);
    // By another save point its half would be taken for this step's.
    const other = half.find((point) => point.before !== id);
    if (other) throw withOutcome(halfDone(other), UNTOUCHED);
    const stopped = half.at(-1);
    // Asked again, perhaps because the answer was lost. What changed in the folder since is not the step's.
    const isOut = ({ undone, brought }: AsidePoint): boolean => !undone && !brought;
    const out = stopped ? undefined : ofFolder.filter((point) => point.before === id && isOut(point)).at(-1);
    if (out) return out;
    if (stopped) await clearBeside(place.root, stopped.left.map(({ path }) => path), stopped.id);
    const besides = stopped ? UNFINISHED : "";

    const found = await untouched(besides, async () => {
      const committed = await readHead(place.root);
      // What a stopped one goes back to is of the commit it was made at, and would undo a newer one.
      const newer = stopped ? await committedSince(place, stopped, committed) : [];
      if (newer.length > 0) {
        throw new SavePointRefused(
          "changed-meanwhile", "These files were committed after setting the step aside was stopped", newer, undefined,
          "Bring the step back, then set it aside again.",
        );
      }
      const now = await readFolder(projectDir, points, before);
      const step = await findStepFiles(place, before, now, committed);
      if (!stopped && step.steps.length + step.restage.length === 0) {
        refuseIgnored(place, before, now);
        return undefined;
      }
      // Before the second save point, which is then not made for nothing.
      if (!stopped) {
        await refuseInTheWay(place.root, step.steps.map(({ path, file }) => (
          { path, from: { file }, to: { file: wasThere(before, committed, path) ? "" : ABSENT } }
        )));
      }
      return { committed, step, aside: stopped ?? await saveStep(place, before, now, step, committed, options.run) };
    });
    if (!found) return null;

    const { committed, step, aside } = found;
    const dir = dirIn(points, aside.id);
    const known = new Set([...aside.left, ...aside.restaged].map(({ path }) => path));
    const since = [...step.steps, ...step.restage].map(({ path }) => path).filter((path) => !known.has(path));
    const refuse = (paths: readonly string[]): SavePointRefused => (stopped ? new SavePointRefused(
      "changed-meanwhile", "These files changed after an earlier try was stopped halfway", [...paths, ...since], undefined,
      "Bring the step back, then set it aside again. Your changes to these files stay, and are set aside with it then.",
    ) : changedMeanwhile(paths));
    try {
      await untouched(besides, () => refuseDamaged(dir, aside));
      const { steps, restaged } = movesOf(dir, aside, committed);
      await walk({
        place, dir, id: aside.id, moves: [...steps, ...restaged], git, again: stopped !== undefined, besides, refuse,
        from: { empty: aside.emptyFolders, folderModes: aside.folderModes },
        to: { empty: aside.emptyBefore, folderModes: aside.foldersBefore },
        begin: async () => { if (since.length > 0) throw refuse([]); },
        look: (env) => lookAgain(place, before, aside, committed, env),
        mend: () => mendTheirs(place, theirsIn(place, before), dirIn(points, id), before.folderModes),
        onward: stopped ? "Bring the step back, then set it aside again."
          : "Try again to set the step aside. The changes to these files are then set aside with it.",
      }, options);
    } catch (err) {
      // When all of it is undone the next try starts afresh. A killed one that is refused can still be finished.
      if (!stopped && asRefusal(err).code !== "not-undone") {
        await writeList(dir, { ...aside, finished: true, undone: true })
          // The next try then takes this one up, and finds every file as it was.
          .catch((failure: unknown) => warn(`n-dx could not note that a step was not set aside: ${reasonOf(failure)}`));
      }
      throw err;
    }
    const { undone: _undone, bringing: _bringing, brought: _brought, ...rest } = aside;
    return note(dir, { ...rest, finished: true }, "The step was set aside");
  });
}

/** The person's own unsaved files as they are now, with a look that throws when one is not any more. */
async function holdTheirs(place: Place, moving: ReadonlySet<string>): Promise<{ theirs: FileState[]; look: () => Promise<void> }> {
  const { projectDir, root, prefix } = place;
  const files: FileState[] = [];
  const names = new Map<string, string | undefined>();
  const spellingOf = readSpelling(root);
  const entries = await recordUnsavedEntries(projectDir, (one) => one.startsWith(prefix) && !moving.has(one));
  for (const { path, file, index, ignored } of await leaveOutIgnored(root, entries)) {
    // A repository of its own is not one file, and nothing here goes into it. What git ignores may change at any time.
    if (ignored || file.startsWith("repo:")) continue;
    files.push({ path, file, index, mode: file === ABSENT ? null : await modeOf(join(root, path)) });
    if (file !== ABSENT) names.set(path, await spellingOf(path));
  }
  const look = async (): Promise<void> => {
    const off = new Set(await findOff(place, files));
    const spelledNow = readSpelling(root);
    for (const [path, name] of names) if (await spelledNow(path) !== name) off.add(path);
    if (off.size > 0) throw changedMeanwhile([...off]);
  };
  return { theirs: files, look };
}

export interface BroughtBack extends AsidePoint {
  /** Files that stay as they are now, because somebody changed them since. */
  kept: string[];
}

/**
 * Put what was set aside in the folder again, unsaved, as it was. Throws a
 * {@link SavePointRefused} with everything as it was when one of the files is
 * no longer as setting aside left it. Two kinds stay as they are and are named
 * in `kept`: a file of the person's that the step only staged, and that they
 * changed or staged since; and, after a try that was stopped halfway, a file
 * that is in neither state any more. The step can always be made whole that way.
 */
export async function bringBack(projectDir: string, id: string, options: WalkOptions = {}): Promise<BroughtBack> {
  const aside = await findSavePoint(projectDir, id);
  if (aside.kind !== "aside") {
    throw new SavePointRefused("not-found", "This save point is from before a build. Only a step that was set aside can be brought back.");
  }
  return alone(projectDir, async () => {
    const place = await placeOf(projectDir);
    const git = await readGitState(place.root);
    const dir = dirIn(savePointsDir(projectDir), id);
    const { bringing, ...rest } = aside;
    const isHalf = bringing === true || !aside.finished;
    const besides = isHalf ? UNFINISHED : "";
    // Set aside only in part, put back at once, or brought back before: the files may be here already.
    const again = isHalf || aside.undone === true || aside.brought === true;
    const { steps, restaged, kept } = await untouched(besides, async () => {
      const all = movesOf(dir, aside, await readHead(place.root));
      const known = isHalf ? await movesHalfDone(place, all.steps) : all.steps;
      const still = [...known, ...await movesStillAt(place, all.restaged, true)];
      const changed = [...all.steps, ...all.restaged].filter((move) => !still.includes(move));
      return { ...all, steps: known, kept: changed.map(({ path }) => path) };
    });
    // Asked again, perhaps because the answer was lost. What is staged counts too.
    const isBack = async (): Promise<boolean> => (await movesStillAt(place, steps.map(turned), false)).length === steps.length
      && (await movesStillAt(place, restaged, false)).length === 0;
    if (aside.brought && !isHalf && !aside.undone && await untouched(besides, isBack)) return { ...aside, kept };

    if (again) await clearBeside(place.root, aside.left.map(({ path }) => path), id);
    const { moves, theirs, look } = await untouched(besides, async () => {
      await refuseDamaged(dir, aside);
      const own = await movesStillAt(place, restaged, again);
      const all = [...steps, ...own].map(turned);
      return { moves: all, ...await holdTheirs(place, new Set(all.map(({ path }) => path))) };
    });
    try {
      await walk({
        place, dir, id, moves, git, again, besides, look,
        from: { empty: aside.emptyBefore, folderModes: aside.foldersBefore },
        to: { empty: aside.emptyFolders, folderModes: aside.folderModes },
        refuse: (paths) => new SavePointRefused(
          "files-differ", "These files changed since the step was set aside", paths, undefined, SETTLE,
        ),
        begin: () => writeList(dir, { ...aside, bringing: true }),
        // The aside holds the whole folder, the person's files too.
        mend: () => mendTheirs(place, theirs, dir, aside.foldersBefore),
        onward: isHalf ? "Try again to bring the rest back." : SETTLE,
      }, options);
    } catch (err) {
      if (!isHalf && asRefusal(err).code !== "not-undone") {
        await writeList(dir, rest)
          // The next try, either way, then finds every file as it was before this one.
          .catch((failure: unknown) => warn(`n-dx could not note that a step was not brought back: ${reasonOf(failure)}`));
      }
      throw err;
    }
    const done: AsidePoint = { ...rest, finished: true, brought: true, ...(aside.finished ? {} : { undone: true }) };
    return { ...await note(dir, done, "The step was brought back"), kept };
  });
}

/**
 * The save point of what a stopped step left: the folder as the step left it,
 * and beside it each of the step's files as it goes back to, written by git.
 *
 * @module hench/process/step-copy
 */

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, copyFile, lstat, mkdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { modeOf, type Move, type Place } from "./folder-walk.js";
import { execCheckedGit, NO_HOOKS } from "./git-mutation.js";
import { reasonOf, SavePointRefused } from "./save-point-refusal.js";
import {
  plainMode, savePointsDir, type AsidePoint, type BeforePoint, type FileState, type FolderNow, type RestagedFile,
} from "./save-points.js";
import { writeGitVersion } from "./git-version.js";
import { copyIndex, withScratchIndex } from "./scratch-index.js";
import { ABSENT } from "./tree-files.js";
import { createIn, dirIn, originOf, writeCopies, type CopiedFile } from "./unsaved-copy.js";
import { hashFile, type RecordedEntry } from "./unsaved-files.js";
import { entryBack, putEntries } from "./unsaved-put-back.js";

const GIT_TIMEOUT = 120_000;

/** The stopped run, and the files its record names, repository-relative. */
export interface StoppedRun {
  id: string;
  named: readonly string[];
}

/** Files of an aside that it no longer holds as they were. */
export async function findDamaged(dir: string, { files, left, restaged }: AsidePoint): Promise<string[]> {
  // Without the execute bit: whether git tracks it is a setting, and the mode is in the list.
  const holds = async (path: string, file: string): Promise<boolean> =>
    file === ABSENT || await hashFile(path, false).catch(() => "") === file.replace(/\+x$/, "");
  const damaged = new Set<string>();
  for (const { path, file } of files) if (!(await holds(join(dir, "files", path), file))) damaged.add(path);
  for (const { path, objects = [] } of [...files, ...restaged]) {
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

/** What a walk does with an aside, from how the step left the folder to how setting it aside does. */
export interface AsideMoves {
  /** The step's files. */
  steps: Move[];
  /** Files of the person's that stay, and only get the index entry they had. */
  restaged: Move[];
}

export function movesOf(dir: string, aside: AsidePoint, committed: ReadonlyMap<string, string>): AsideMoves {
  const files = new Map(aside.files.map((file) => [file.path, file]));
  const moveTo = ({ objects: own = [], ...to }: RestagedFile, held: string): Move => {
    const was = files.get(to.path)!;
    const { path, file, mode, flag } = was;
    const from: FileState = { path, file, mode, index: entryBack(was, committed), ...(flag ? { flag } : {}) };
    const objects = [...was.objects ?? [], ...own];
    return { path, from, to, sources: { from: join(dir, "files"), to: join(dir, held) }, ...(objects.length > 0 ? { objects } : {}) };
  };
  return { steps: aside.left.map((to) => moveTo(to, "left")), restaged: aside.restaged.map((to) => moveTo(to, "files")) };
}

/** Whether a file that had nothing unsaved before the step was there. */
export const wasThere = (before: BeforePoint, committed: ReadonlyMap<string, string>, path: string): boolean =>
  committed.has(path) && before.marked[path]?.there !== false;

/** Git's own words are a command line and what a filter printed. They stay the cause. */
function cannotWrite(cause: unknown): SavePointRefused {
  const file = /^fatal: (.+): smudge filter .* failed$/m.exec(reasonOf(cause))?.[1];
  return new SavePointRefused(
    "not-saved", "Git could not write its own version of the step's files", file ? [file] : [], cause,
  );
}

/** Write git's copy of the step's files to `<dir>/left/`, and say what each file goes back to. */
async function writeLeft(
  { projectDir, root, trackMode, prefix }: Place, dir: string, before: BeforePoint, steps: readonly RecordedEntry[],
  committed: ReadonlyMap<string, string>,
): Promise<FileState[]> {
  const left = join(dir, "left");
  await mkdir(left);
  await withScratchIndex(projectDir, async ({ index, realIndex, env, noHooks }) => {
    if (existsSync(realIndex)) await copyIndex(realIndex, index);
    // Attributes that may be unsaved: the person's own, and those of the folders above the project, which no save
    // point lists.
    const attributes = before.files.filter(({ path }) => basename(path) === ".gitattributes").map(({ path }) => path);
    for (let at = prefix; at !== "" && at !== ".";) {
      at = dirname(at);
      const path = at === "." ? ".gitattributes" : `${at}/.gitattributes`;
      if ((await lstat(join(root, path)).catch(() => undefined))?.isFile()) attributes.push(path);
    }
    // Without marks: git writes no file it was told is not there.
    await putEntries(dir, root, steps.map(({ path }) => ({ file: { path }, index: committed.get(path) ?? "" })), env);
    await writeGitVersion({
      projectDir, root, into: left, env, noHooks, attributes, strict: true,
      paths: steps.filter(({ path }) => wasThere(before, committed, path)).map(({ path }) => path),
    }).catch((err: unknown) => { throw cannotWrite(err); });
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
    states.push({ ...state, file: await hashFile(written, trackMode), mode: await modeOf(written) });
  }
  return states;
}

/** The files whose index entries the step changed, as they go back to, with the staged versions only the save point has. */
async function writeRestaged(
  dir: string, beforeDir: string, before: BeforePoint, restage: readonly RecordedEntry[], committed: ReadonlyMap<string, string>,
): Promise<RestagedFile[]> {
  const theirs = new Map(before.files.map((file) => [file.path, file]));
  const restaged: RestagedFile[] = [];
  for (const { path } of restage) {
    const { file, mode, flag, objects, ...was } = theirs.get(path)!;
    const index = entryBack({ ...was, file, mode }, committed);
    for (const id of objects ?? []) {
      await mkdir(join(dir, "index"), { recursive: true });
      await copyFile(join(beforeDir, "index", id), join(dir, "index", id));
    }
    restaged.push({ path, file, mode, index, ...(flag && index !== "" ? { flag } : {}), ...(objects ? { objects } : {}) });
  }
  return restaged;
}

/** What a step did: its files, and those of the person's of which it only changed the index entry. */
export interface StepFiles {
  steps: RecordedEntry[];
  restage: RecordedEntry[];
}

/** Make the second save point: the folder as the step left it, and what each of the step's files goes back to. */
export async function saveStep(
  place: Place, before: BeforePoint, now: FolderNow, { steps, restage }: StepFiles, committed: ReadonlyMap<string, string>,
  run: StoppedRun | undefined,
): Promise<AsidePoint> {
  const id = randomUUID();
  const named = new Set(run?.named);
  const listed = new Set(now.entries.map(({ path }) => path));
  const points = savePointsDir(place.projectDir);
  return createIn(points, id, async (dir): Promise<AsidePoint> => {
    const all = [...now.entries, ...[...steps, ...restage].filter(({ path }) => !listed.has(path))];
    const files: CopiedFile[] = await writeCopies(place.projectDir, dir, all);
    const left = (await writeLeft(place, dir, before, steps, committed)).sort((a, b) => (a.path < b.path ? -1 : 1));
    return {
      ...await originOf(place.projectDir), ...now.facts,
      id, kind: "aside", project: before.project, request: before.request, before: before.id, ...(run ? { run: run.id } : {}),
      files, left, unnamed: left.map(({ path }) => path).filter((path) => !named.has(path)),
      restaged: await writeRestaged(dir, dirIn(points, before.id), before, restage, committed),
      emptyBefore: before.emptyFolders, foldersBefore: before.folderModes, finished: false,
    };
  });
}

/**
 * The save point of what a stopped step left: the folder as the step left it,
 * and beside it each of the step's files as it goes back to, written by git.
 *
 * @module hench/process/step-copy
 */

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, copyFile, lstat, mkdir, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { execStdout } from "./exec.js";
import { modeOf, type Move, type Place } from "./folder-walk.js";
import { execCheckedGit, NO_HOOKS } from "./git-mutation.js";
import {
  plainMode, reasonOf, SavePointRefused, savePointsDir, type AsidePoint, type BeforePoint, type FileState, type FolderNow,
} from "./save-points.js";
import { withScratchIndex } from "./scratch-index.js";
import { ABSENT } from "./tree-files.js";
import { createIn, gitDirOf, originOf, writeCopies, type CopiedFile } from "./unsaved-copy.js";
import { hashFile, LIST_BUFFER, type RecordedEntry } from "./unsaved-files.js";
import { entryBack, putEntries } from "./unsaved-put-back.js";

const GIT_TIMEOUT = 120_000;

/** The stopped run, and the files its record names, repository-relative. */
export interface StoppedRun {
  id: string;
  named: readonly string[];
}

/** Files of an aside that it no longer holds as they were. */
export async function findDamaged(dir: string, { files, left }: AsidePoint): Promise<string[]> {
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
export function movesOf(dir: string, aside: AsidePoint, committed: ReadonlyMap<string, string>): Move[] {
  const files = new Map(aside.files.map((file) => [file.path, file]));
  return aside.left.map((to): Move => {
    const { path, file, mode, flag, objects } = files.get(to.path)!;
    const index = entryBack(files.get(path)!, committed);
    const from: FileState = { path, file, mode, index, ...(flag ? { flag } : {}) };
    return { path, from, to, sources: { from: join(dir, "files"), to: join(dir, "left") }, ...(objects ? { objects } : {}) };
  });
}

/** Whether a file that had nothing unsaved before the step was there. */
export const wasThere = (before: BeforePoint, committed: ReadonlyMap<string, string>, path: string): boolean =>
  committed.has(path) && before.marked[path]?.there !== false;

/**
 * Settings with which git runs its filters in the folder `NDX_TOP` names, as it
 * does when that is its work tree, and fails when one of them does.
 */
async function filtersAtTop(projectDir: string): Promise<string[]> {
  const listed = await execStdout(
    "git", ["config", "-z", "--get-regexp", "^filter\\..*\\.(smudge|process)$"], { cwd: projectDir, timeout: GIT_TIMEOUT },
  );
  const commands = new Map<string, string>();
  for (const line of listed.split("\0").filter(Boolean)) {
    const [key, ...command] = line.split("\n");
    commands.set(key!, command.join("\n"));
  }
  return [...commands].filter(([, command]) => command !== "").flatMap(([key, command]) => [
    "-c", `${key}=cd "$NDX_TOP" && unset GIT_WORK_TREE && ${command}`, "-c", `${key.replace(/\w+$/, "required")}=true`,
  ]);
}

/** Git's own words are a command line and what a filter printed. They stay the cause. */
function cannotWrite(cause: unknown): SavePointRefused {
  const file = /^fatal: (.+): smudge filter .* failed$/m.exec(reasonOf(cause))?.[1];
  return new SavePointRefused(
    "not-saved", "Git could not write its own version of the step's files, so nothing was changed.", file ? [file] : [], cause,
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
    if (existsSync(realIndex)) await copyFile(realIndex, index);
    // Attributes that may be unsaved: the person's own, and those of the folders above the project, which no save
    // point lists.
    const attributes = before.files
      .filter(({ path, kind }) => basename(path) === ".gitattributes" && kind === "file").map(({ path }) => path);
    for (let at = prefix; at !== "" && at !== ".";) {
      at = dirname(at);
      const path = at === "." ? ".gitattributes" : `${at}/.gitattributes`;
      if ((await lstat(join(root, path)).catch(() => undefined))?.isFile()) attributes.push(path);
    }
    // Without marks: git writes no file it was told is not there. Attributes go by the folder only when the index has none.
    await putEntries(dir, root, [
      ...steps.map(({ path }) => ({ file: { path }, index: committed.get(path) ?? "" })),
      ...attributes.map((path) => ({ file: { path }, index: "" })),
    ], env);
    for (const path of attributes) {
      await mkdir(dirname(join(left, path)), { recursive: true });
      await copyFile(join(root, path), join(left, path));
    }
    const input = steps.filter(({ path }) => wasThere(before, committed, path)).map(({ path }) => `${path}\0`).join("");
    await execCheckedGit(left, [...await filtersAtTop(projectDir), "checkout-index", "-f", "-z", "--stdin"], GIT_TIMEOUT, {
      ...env, GIT_DIR: await gitDirOf(projectDir), GIT_WORK_TREE: left, NDX_TOP: root,
    }, { hooksPath: noHooks, maxBuffer: LIST_BUFFER, input }).catch((err: unknown) => { throw cannotWrite(err); });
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
    states.push({ ...state, file: await hashFile(written, trackMode), mode: await modeOf(written) });
  }
  return states;
}

/** Make the second save point: the folder as the step left it, and what each of the step's files goes back to. */
export async function saveStep(
  place: Place, before: BeforePoint, now: FolderNow, steps: readonly RecordedEntry[], committed: ReadonlyMap<string, string>,
  run: StoppedRun | undefined,
): Promise<AsidePoint> {
  const id = randomUUID();
  const named = new Set(run?.named);
  const listed = new Set(now.entries.map(({ path }) => path));
  return createIn(savePointsDir(place.projectDir), id, async (dir): Promise<AsidePoint> => {
    const all = [...now.entries, ...steps.filter(({ path }) => !listed.has(path))];
    const files: CopiedFile[] = await writeCopies(place.projectDir, dir, all);
    const left = (await writeLeft(place, dir, before, steps, committed)).sort((a, b) => (a.path < b.path ? -1 : 1));
    return {
      ...await originOf(place.projectDir), ...now.facts,
      id, kind: "aside", request: before.request, before: before.id, ...(run ? { run: run.id } : {}),
      files, left, unnamed: left.map(({ path }) => path).filter((path) => !named.has(path)),
      emptyBefore: before.emptyFolders, finished: false,
    };
  });
}

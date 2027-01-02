/**
 * Git's index while somebody is in the middle of something with it: a merge, a
 * pick, a conflict that is not resolved. The commit that ends it takes what is
 * in the index, so a `--keep-unsaved` build neither stages nor unstages then.
 *
 * @module hench/process/busy-index
 */

import type { UnsavedFile } from "../schema/index.js";
import { info } from "../types/output.js";
import { operationName } from "./git-operation.js";
import { listDirtyEntries, type DirtyEntry } from "./unsaved-files.js";
import { wasIgnored } from "./unsaved-ignored.js";
import { formatIndexLeftAlone, sameAs } from "./unsaved-messages.js";
import { draftOriginals, ignoredOriginals } from "./unsaved-originals.js";
import { keepUnsavedStart } from "./unsaved-start.js";

type Recorded = ReadonlyArray<Pick<UnsavedFile, "path"> & Partial<UnsavedFile>>;

/** Whether an entry is a conflict's: three modes, then three objects. */
export const isConflict = ({ index }: Pick<DirtyEntry, "index">): boolean => index.split(" ").length >= 6;

/**
 * Why n-dx must not write to the index now, as the start of a sentence, or
 * undefined. A conflict that was there when the build started, and is as it
 * was, is one of the person's unsaved files and no reason.
 */
export async function busyIndex(
  projectDir: string, recorded: Recorded, entries?: readonly DirtyEntry[],
): Promise<string | undefined> {
  const operation = await operationName(projectDir);
  if (operation) return `Git is in the middle of a ${operation} in this folder`;
  const before = new Map(recorded.map(({ path, index }) => [path, index]));
  const isNew = (entry: DirtyEntry): boolean => isConflict(entry) && before.get(entry.path) !== entry.index;
  return (entries ?? await listDirtyEntries(projectDir)).some(isNew)
    ? "Files in this folder have conflicts that are not resolved"
    : undefined;
}

/**
 * Say once why everything `staged` stays so, and which of it was the person's
 * alone when the build started: the commit they make next would take it.
 */
export async function sayIndexLeftAlone(
  projectDir: string, why: string, recorded: Recorded, staged: readonly DirtyEntry[],
): Promise<void> {
  const start = keepUnsavedStart(projectDir);
  const before = new Map(recorded.map(({ path, index }) => [path, index]));
  const theirs: string[] = [];
  const objectIn = (index: string): string => index.split(" ")[1] ?? "";
  const objects = staged.filter(({ path }) => !before.has(path)).map(({ index }) => objectIn(index)).filter(Boolean);
  const originals = new Map([...await draftOriginals(projectDir, objects), ...await ignoredOriginals(projectDir, objects)]);
  for (const { path, index } of staged) {
    if (before.has(path)) {
      if (before.get(path) !== index) theirs.push(path);
      continue;
    }
    if (!start) continue;
    const original = originals.get(objectIn(index));
    if (wasIgnored(start.ignored, path)) theirs.push(path);
    else if (original !== undefined) theirs.push(sameAs(path, original));
  }
  const untold = theirs.filter((name) => !start?.leftStaged.has(name)).sort();
  if (start?.leftStaged.has(why) && untold.length === 0) return;
  for (const name of [why, ...untold]) start?.leftStaged.add(name);
  info(`\n${formatIndexLeftAlone(why, untold)}`);
}

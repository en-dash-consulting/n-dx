/**
 * Which ignored or unsaved file of the person's holds the same as something a
 * commit of a `--keep-unsaved` run would hold, or holds. Every place that
 * compares asks here, for all its files at once, so the rule is the same
 * everywhere.
 *
 * @module hench/process/unsaved-originals
 */

import { info } from "../types/output.js";
import { readTreeFacts } from "./tree-files.js";
import { committedAmong } from "./unsaved-history.js";
import { readPast, type IgnoredContents } from "./unsaved-ignored.js";
import { formatUnchecked } from "./unsaved-messages.js";
import { keepUnsavedStart, type KeepUnsavedStart } from "./unsaved-start.js";

/** Name what could not be read or compared, each once. */
export function sayUnchecked(projectDir: string): void {
  const ignored = keepUnsavedStart(projectDir)?.ignored;
  if (!ignored) return;
  const untold = [...ignored.unchecked].filter(([path]) => !ignored.saidUnchecked.has(path));
  if (untold.length === 0) return;
  for (const [path] of untold) ignored.saidUnchecked.add(path);
  info(`\n${formatUnchecked(untold.map(([path, why]) => ({ path, why })))}`);
}

/**
 * The ignored file each of `objects` holds the content of, for those that do.
 * What a file in an ignored folder held is not private when a commit from
 * before the build held it: an output folder is often from an older version.
 *
 * @param about.contents What ignored files hold; at the start when left out.
 * @param about.sizes Sizes of files the objects are of, when git may not have them yet.
 */
export async function ignoredOriginals(
  projectDir: string, objects: Iterable<string>, about: { contents?: IgnoredContents; sizes?: readonly number[] } = {},
): Promise<Map<string, string>> {
  const start = keepUnsavedStart(projectDir);
  const asked = new Set(objects);
  if (!start || asked.size === 0) return new Map();
  const { contents = start.ignored, sizes } = about;
  await readPast(projectDir, start.ignored, contents, [...asked], sizes);
  sayUnchecked(projectDir);
  return notCommittedBefore(projectDir, start, asked, contents.held, (object) => contents.inFolders.get(object) ?? []);
}

/**
 * The person's unsaved file each of `objects` holds the content of, for those
 * that do. What a commit from before the start held does not count.
 */
export async function draftOriginals(projectDir: string, objects: Iterable<string>): Promise<Map<string, string>> {
  const start = keepUnsavedStart(projectDir);
  if (!start) return new Map();
  return notCommittedBefore(projectDir, start, new Set(objects), start.theirs, (object) => start.theirForms.get(object) ?? [object]);
}

/**
 * Those of `objects` that `held` knows, each with its file. Left out is one
 * with a form in a commit from before the start: git may have it with other
 * line ends. Git is asked once about all of them.
 */
async function notCommittedBefore(
  projectDir: string, start: KeepUnsavedStart, objects: ReadonlySet<string>, held: ReadonlyMap<string, string>,
  formsOf: (object: string) => readonly string[],
): Promise<Map<string, string>> {
  const known = [...objects].filter((object) => held.has(object));
  const unasked = [...new Set(known.flatMap(formsOf))].filter((form) => !start.inHistory.has(form));
  if (unasked.length > 0) {
    const { root } = await readTreeFacts(projectDir);
    // When git cannot say, they are named: once too often is better than not at all.
    const old = await committedAmong(root, unasked, start.history.tips).catch(() => new Set<string>());
    for (const form of unasked) start.inHistory.set(form, old.has(form));
  }
  return new Map(known.filter((object) => !formsOf(object).some((form) => start.inHistory.get(form)))
    .map((object) => [object, held.get(object)!]));
}

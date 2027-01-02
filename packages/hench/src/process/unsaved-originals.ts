/**
 * Which ignored file of the person's holds the same as something a commit of a
 * `--keep-unsaved` run would hold, or holds. Every place that compares asks
 * here, so the rule is the same everywhere.
 *
 * @module hench/process/unsaved-originals
 */

import { info } from "../types/output.js";
import { readTreeFacts } from "./tree-files.js";
import { wasCommitted } from "./unsaved-history.js";
import { readPast, type IgnoredContents } from "./unsaved-ignored.js";
import { formatUnchecked } from "./unsaved-messages.js";
import { keepUnsavedStart } from "./unsaved-start.js";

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
  const originals = new Map<string, string>();
  const start = keepUnsavedStart(projectDir);
  const asked = new Set(objects);
  if (!start || asked.size === 0) return originals;
  const { contents = start.ignored, sizes } = about;
  await readPast(projectDir, start.ignored, contents, [...asked], sizes);
  sayUnchecked(projectDir);
  for (const object of asked) {
    const original = contents.held.get(object);
    if (original === undefined) continue;
    let isOld: boolean | undefined = false;
    // Git may have it with other line ends than the file in the folder.
    for (const form of contents.inFolders.get(object) ?? []) {
      isOld = start.inHistory.get(form);
      if (isOld === undefined) {
        const { root } = await readTreeFacts(projectDir);
        // When git cannot say, it is named: once too often is better than not at all.
        isOld = await wasCommitted(root, form, start.history.tips).catch(() => false);
        start.inHistory.set(form, isOld);
      }
      if (isOld) break;
    }
    if (!isOld) originals.set(object, original);
  }
  return originals;
}

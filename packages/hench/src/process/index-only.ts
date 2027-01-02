/**
 * Which staged versions are nowhere but in git's index, so that unstaging or
 * staging over one would lose it. For `--keep-unsaved` runs.
 *
 * @module hench/process/index-only
 */

import { lstat, readlink } from "node:fs/promises";
import { join } from "node:path";
import { isConflict } from "./busy-index.js";
import { getCurrentHead } from "./exec.js";
import { readableFiles } from "./ignored-contents.js";
import { INTENT_TO_ADD, readCommitEntries, type DirtyEntry } from "./unsaved-files.js";
import { objectId, objectsByPath, readObjectFormat, type ObjectFormat } from "./unsaved-history.js";

/** The objects each file would be committed as: none when it cannot be read, and no entry when there is no file. */
async function objectsInFiles(root: string, paths: readonly string[], format: ObjectFormat): Promise<Map<string, readonly string[]>> {
  const found = new Map<string, readonly string[]>();
  for (const path of paths) {
    const absPath = join(root, path);
    const entry = await lstat(absPath).catch(() => undefined);
    if (entry) found.set(path, entry.isSymbolicLink() ? [objectId(await readlink(absPath, { encoding: "buffer" }), format)] : []);
  }
  const files = await readableFiles(root, paths, lstat);
  for (const [path, objects] of await objectsByPath(root, files, format).catch(() => new Map<string, string[]>())) found.set(path, objects);
  return found;
}

/** The mode git gives a regular file; undefined for anything else. */
async function modeOfFile(absPath: string): Promise<string | undefined> {
  const entry = await lstat(absPath).catch(() => undefined);
  return entry?.isFile() ? (entry.mode & 0o100 ? "100755" : "100644") : undefined;
}

/**
 * Those of `staged` whose staged version is nowhere else: neither HEAD nor the
 * file holds it, as when somebody staged a file while the build was running
 * and went on editing it. A file that is staged as deleted is one when it is
 * there again with something else than HEAD holds. A permission counts as well.
 */
export async function heldByIndexOnly(root: string, staged: readonly DirtyEntry[]): Promise<Set<string>> {
  const only = new Set<string>();
  // What `git add -N` marks has no content, and a conflict's versions are in commits.
  const changed = staged.filter((entry) => entry.unstaged && entry.index !== INTENT_TO_ADD && !isConflict(entry));
  if (changed.length === 0) return only;
  const format = await readObjectFormat(root);
  const committed = await readCommitEntries(root, getCurrentHead(root));
  const inFiles = await objectsInFiles(root, changed.map(({ path }) => path), format);
  for (const { path, index } of changed) {
    const [mode, object] = index.split(" ") as [string, string];
    const [headMode, inHead] = committed.get(path)?.split(" ") ?? [];
    const inFile = inFiles.get(path);
    const isLost = /^0+$/.test(object)
      ? inFile !== undefined && !(inHead !== undefined && inFile.includes(inHead))
      : object !== inHead && !inFile?.includes(object) && object !== objectId(Buffer.alloc(0), format)
        || headMode !== undefined && mode !== headMode && mode !== await modeOfFile(join(root, path));
    if (isLost) only.add(path);
  }
  return only;
}

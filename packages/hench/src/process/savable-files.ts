/**
 * The unsaved files somebody can save with `hench unsaved save`, each with a
 * fingerprint of the version that is there. Only reads.
 *
 * @module hench/process/savable-files
 */

import { existsSync, type Stats } from "node:fs";
import { lstat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isConflict } from "./busy-index.js";
import { readKnownTree } from "./known-tree.js";
import type { FileVersion } from "./save-point-refusal.js";
import { hashFile, isBehindLink, listDirtyEntries, UnsavedFilesUnreadableError } from "./unsaved-files.js";

/** As many as somebody looks through. */
export const MOST_SAVABLE = 200;

/** n-dx's own folders and files, wherever in the repository the project is. n-dx saves these itself. */
const OURS = /(?:^|\/)(?:\.(?:rex|hench|sourcevision|ndx)\/|\.hench-commit-msg\.txt$|claude_commands\.log)/;

/** What is there by this name, or undefined: behind a link it is a file somewhere else. */
export async function entryAt(root: string, path: string): Promise<Stats | undefined> {
  return await isBehindLink(root, path) ? undefined : lstat(join(root, path)).catch(() => undefined);
}

/** Whether `path`, which is relative, is a repository inside this one or in one. */
export function isInInnerRepository(root: string, path: string): boolean {
  for (let at = path; at !== "."; at = dirname(at)) if (existsSync(join(root, at, ".git"))) return true;
  return false;
}

/**
 * Those that are there, at most {@link MOST_SAVABLE} of them, and how many
 * `more` there are. With `only` none but these. One that can't be read is left
 * out: it can't be saved.
 */
export async function listSavable(
  projectDir: string, { only, most = MOST_SAVABLE }: { only?: readonly string[]; most?: number } = {},
): Promise<{ files: FileVersion[]; more: number }> {
  const { root, trackMode } = await readKnownTree(projectDir);
  const named = only && new Set(only);
  const files: FileVersion[] = [];
  let more = 0;
  for (const entry of await listDirtyEntries(projectDir)) {
    const { path } = entry;
    if ((named && !named.has(path)) || OURS.test(path) || isConflict(entry) || isInInnerRepository(root, path)) continue;
    const there = await entryAt(root, path);
    if (!there?.isFile() && !there?.isSymbolicLink()) continue;
    if (files.length === most) {
      more++;
      continue;
    }
    try {
      files.push({ path, fingerprint: await hashFile(join(root, path), trackMode) });
    } catch (err) {
      if (!(err instanceof UnsavedFilesUnreadableError)) throw err;
    }
  }
  return { files, more };
}

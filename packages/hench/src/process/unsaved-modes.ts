/**
 * The permission bits of a person's unsaved files. Git and the hash of a file
 * know the owner's execute bit only, so a file made readable for others looks
 * the same to both.
 *
 * @module hench/process/unsaved-modes
 */

import { chmod, lstat } from "node:fs/promises";
import { join } from "node:path";
import type { UnsavedFile } from "../schema/index.js";
import { info } from "../types/output.js";
import { readTreeFacts } from "./tree-files.js";
import { hashFile } from "./unsaved-files.js";

type WithMode = Pick<UnsavedFile, "path" | "mode">;

/** Files whose permission bits are no longer what they were, with those they have now. */
async function readOtherModes(root: string, files: readonly WithMode[]): Promise<Map<string, number>> {
  const others = new Map<string, number>();
  for (const { path, mode } of files) {
    if (typeof mode !== "number") continue;
    const entry = await lstat(join(root, path)).catch(() => undefined);
    if (entry?.isFile() && (entry.mode & 0o7777) !== mode) others.set(path, entry.mode & 0o7777);
  }
  return others;
}

/** Paths of the files whose permission bits are no longer what they were. */
export async function otherModes(root: string, files: readonly WithMode[]): Promise<Set<string>> {
  return new Set((await readOtherModes(root, files)).keys());
}

/**
 * Give each file its old permissions back where nothing else of it changed, and
 * say so. Gives back the paths where that could not be done; a file that holds
 * something else is not among them and stays as it is.
 */
export async function putModesBack(projectDir: string, files: readonly UnsavedFile[]): Promise<string[]> {
  if (files.length === 0) return [];
  const { root, trackMode } = await readTreeFacts(projectDir);
  const now = await readOtherModes(root, files);
  const back: string[] = [];
  const failed: string[] = [];
  for (const { path, file, mode } of files) {
    const became = now.get(path);
    if (became === undefined) continue;
    const absPath = join(root, path);
    try {
      // Before it is read: the new permissions may not allow that.
      await chmod(absPath, mode!);
      if (await hashFile(absPath, trackMode) === file) back.push(path);
      else await chmod(absPath, became);
    } catch {
      failed.push(path);
    }
  }
  if (back.length > 0) {
    info(`The permissions of these files changed while the build was running, and n-dx set them back: ${back.join(", ")}.`);
  }
  return failed;
}

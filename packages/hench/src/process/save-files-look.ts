/**
 * The look at a commit of `hench unsaved save` once the project's hooks ran and
 * before git makes it: what they staged beside the files goes out again.
 *
 * Not the look of a build (`unsaved-commit-look.ts`): a build may commit no
 * file of the person's, and here that is what is committed.
 *
 * @module hench/process/save-files-look
 */

import { resolve } from "node:path";
import { execGitMutation, NO_HOOKS } from "./git-mutation.js";
import { heldByIndexOnly } from "./index-only.js";
import type { RefusalCode, SavePointRefused } from "./save-point-refusal.js";
import { readIndexEntries } from "./unsaved-files.js";

const GIT_TIMEOUT = 120_000;

/** Mode and object of each path in an index. */
export type Entries = ReadonlyMap<string, string>;

export const entriesIn = async (root: string, env?: NodeJS.ProcessEnv): Promise<Entries> =>
  new Map([...await readIndexEntries(root, env)].map(([path, { index }]) => [path, index]));

export interface SaveLook {
  root: string;
  /** What git is about to make the commit from. */
  indexFile: string;
  /** What that held before the hooks ran. */
  handed: Entries;
  /** What the person had staged. */
  index: Entries;
  saving: readonly string[];
  refuse(code: RefusalCode, message: string, files: readonly string[]): SavePointRefused;
}

/**
 * Throws when a hook staged another version of a file that is being saved, or
 * something that is in no file and would be lost when it is taken out. It would
 * do so each time it runs.
 */
export async function lookAtSave({ root, indexFile, handed, index, saving, refuse }: SaveLook): Promise<void> {
  const env = { ...process.env, GIT_INDEX_FILE: resolve(root, indexFile) };
  const now = await entriesIn(root, env);
  const changed = [...new Set([...now.keys(), ...handed.keys()])].filter((path) => now.get(path) !== handed.get(path));
  if (changed.length === 0) return;
  const restaged = changed.filter((path) => saving.includes(path));
  if (restaged.length > 0) {
    throw refuse("hook-in-the-way", "The project's own check stages another version of these files than the folder has.", restaged);
  }

  const added = changed.flatMap((path) => {
    const entry = now.get(path);
    if (entry === undefined || entry === index.get(path) || entry.startsWith("160000 ")) return [];
    return [{ path, staged: true, unstaged: true, index: entry }];
  });
  const lost = await heldByIndexOnly(root, added);
  if (lost.size > 0) {
    throw refuse("hook-in-the-way", "The project's own check stages something that is in no file and would be lost.", [...lost]);
  }

  const none = "0".repeat(handed.get(saving[0]!)!.split(" ")[1]!.length);
  const input = changed.map((path) => `${handed.get(path) ?? `0 ${none}`}\t${path}\0`).join("");
  await execGitMutation(root, ["update-index", "-z", "--index-info"], GIT_TIMEOUT, env, { hooksPath: NO_HOOKS, input });
}

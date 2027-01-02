/**
 * Where a folder is in its repository, for what writes a person's files or
 * records them by that place. Git that gives no answer is not the same as no
 * repository: taken for it, a project in a folder of its repository would count
 * as all of it, and `pkg/a.txt` would be written to `pkg/pkg/a.txt`.
 *
 * @module hench/process/known-tree
 */

import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { knownRepoPrefix } from "../store/artifacts.js";
import { readTreeFacts } from "./tree-files.js";

/** Git could not list the folder, so nobody can say whether the person's files are as they were. */
export class UnsavedFilesUncheckedError extends Error {
  constructor(cause: unknown, message?: string) {
    super(
      message ?? "The files that were unsaved before the build could not be checked, because git could not read this folder.",
      { cause },
    );
    this.name = "UnsavedFilesUncheckedError";
  }
}

/** The repository a folder is in, as its `.git` shows; undefined for none. Git is not asked. */
export function repositoryAbove(dir: string): string | undefined {
  for (let at = resolve(dir), up = dirname(at); ; at = up, up = dirname(at)) {
    if (existsSync(join(at, ".git"))) return at;
    if (up === at) return undefined;
  }
}

/** Throw when `projectDir` is in a repository git refuses to read, which is not the same as none. */
export function refuseUnansweredRepository(projectDir: string): void {
  const repository = repositoryAbove(projectDir);
  if (repository) throw new UnsavedFilesUncheckedError(new Error(`git could not read the repository at ${repository}`));
}

/** {@link readTreeFacts}. Throws when there is a repository and git does not say where; outside one it does not. */
export async function readKnownTree(projectDir: string): ReturnType<typeof readTreeFacts> {
  const facts = await readTreeFacts(projectDir);
  if (!facts.inRepository) refuseUnansweredRepository(projectDir);
  return facts;
}

/** The project's folder in its repository, as `repoRelativePrefix` gives it. Throws like {@link readKnownTree}. */
export async function readKnownPrefix(projectDir: string): Promise<string> {
  const prefix = await knownRepoPrefix(projectDir);
  if (prefix === undefined) refuseUnansweredRepository(projectDir);
  return prefix ?? "";
}

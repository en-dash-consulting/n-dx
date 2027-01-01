/**
 * Whether a build runs in any project of this copy of the repository. What
 * changes files for a person (save-points.ts, `hench unsaved`) asks it once it
 * has a lock of its own, and a build looks for that lock once it has its own,
 * so one of the two always sees the other.
 *
 * Each project keeps its builds' locks in its own folder, and nothing lists the
 * projects. So a build in a folder below the repository's leaves a small file
 * with that folder's path at `<git common dir>/ndx/projects/<worktree>/`, once
 * and for good: only the project's lock says that a build runs.
 *
 * @module hench/process/checkout-builds
 */

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getGitCommonDir } from "../prd/llm-gateway.js";
import { knownRepoPrefix } from "../store/artifacts.js";
import { resolveHenchPaths } from "../store/paths.js";
import { readKnownTree, refuseUnansweredRepository } from "./known-tree.js";
import { collectLiveLocks, locksDirOf } from "./run-liveness.js";
import { gitDirOf, worktreeDirName } from "./unsaved-copy.js";

/** What `read` gives, or `otherwise` when the file or folder is not there. */
const ifThere = <T>(read: Promise<T>, otherwise: T): Promise<T> => read.catch((err: NodeJS.ErrnoException) => {
  if (err.code === "ENOENT" || err.code === "ENOTDIR") return otherwise;
  throw err;
});

/** Where the projects of this worktree are noted, or null outside a repository. */
async function projectsDir(projectDir: string): Promise<string | null> {
  const common = getGitCommonDir(projectDir);
  return common && join(common, "ndx", "projects", worktreeDirName(await gitDirOf(projectDir)).replace("/", "-") || "main");
}

/**
 * Note that builds run in this project. The build has its lock by then and
 * looks for that of {@link findBuild}'s caller after it. Throws when it can't be
 * noted. The repository's own folder is always asked, so nothing is noted for it.
 */
export async function noteProject(projectDir: string): Promise<void> {
  const dir = await projectsDir(projectDir);
  if (!dir) return refuseUnansweredRepository(projectDir);
  const project = await knownRepoPrefix(projectDir);
  if (project === undefined) throw new Error("git did not say where this folder is in its repository");
  if (project === "") return;
  const file = join(dir, createHash("sha256").update(project).digest("hex"));
  if (await ifThere(readFile(file, "utf-8"), "") === project) return;
  await mkdir(dir, { recursive: true, mode: 0o700 });
  // Renamed into place, so that a build that is killed here leaves no half a path.
  const made = join(dir, `.${randomUUID()}`);
  await writeFile(made, project, { mode: 0o600 });
  await rename(made, file);
}

/** What says whether a build runs can't be read: a project's folder, or the note of where one is. */
export class BuildsUnreadableError extends Error {
  constructor(readonly path: string, cause: unknown) {
    super(`n-dx could not read ${path}`, { cause });
    this.name = "BuildsUnreadableError";
  }
}

/** What `read` gives of `path`; an error names it. */
const naming = <T>(path: string, read: Promise<T>): Promise<T> =>
  read.catch((err: unknown) => { throw new BuildsUnreadableError(path, err); });

/** A project with a build, by its real path, and whether it is the one asked from. */
export interface RunningBuild {
  folder: string;
  isHere: boolean;
}

/**
 * The build that runs in this project or else in another one of this worktree;
 * undefined for none. Throws when git does not say where that is, and a
 * {@link BuildsUnreadableError} when a project can't be looked into.
 */
export async function findBuild(projectDir: string): Promise<RunningBuild | undefined> {
  const { root } = await readKnownTree(projectDir);
  const dir = await projectsDir(projectDir);
  if (!dir) refuseUnansweredRepository(projectDir);
  if (!dir) return undefined;
  const noted: string[] = [];
  for (const name of await ifThere(readdir(dir), [])) {
    const note = join(dir, name);
    if (!name.startsWith(".")) noted.push(join(root, await naming(note, readFile(note, "utf-8"))));
  }
  const projects = new Set<string>();
  for (const project of [projectDir, root, ...noted]) {
    // One that is gone has no build, and one by two names is asked once.
    const at = await naming(project, ifThere(realpath(project), undefined));
    if (at !== undefined) projects.add(at);
  }
  const here = await ifThere(realpath(projectDir), undefined);
  for (const project of projects) {
    if (await naming(project, hasLiveLock(project))) return { folder: project, isHere: project === here };
  }
  return undefined;
}

async function hasLiveLock(project: string): Promise<boolean> {
  const locks = locksDirOf(resolveHenchPaths(project).henchDir);
  // To collectLiveLocks a folder it can't open has no locks.
  await ifThere(readdir(locks), []);
  return collectLiveLocks(locks).length > 0;
}

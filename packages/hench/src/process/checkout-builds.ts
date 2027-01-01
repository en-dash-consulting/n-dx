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
import { collectLiveLocks, locksDirOf } from "./run-liveness.js";
import { readTreeFacts } from "./tree-files.js";
import { gitDirOf, worktreeDirName } from "./unsaved-copy.js";
import { refuseUnansweredRepository } from "./unsaved-files.js";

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
 * looks for that of {@link buildRunsIn}'s caller after it. Throws when it can't be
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

/** Whether a build runs in this project, or in another one of this worktree. Throws when git does not say where that is. */
export async function buildRunsIn(projectDir: string): Promise<boolean> {
  const { root, inRepository } = await readTreeFacts(projectDir);
  const dir = await projectsDir(projectDir);
  if (!inRepository || !dir) throw new Error("Git did not say where this folder is in its repository.");
  const noted: string[] = [];
  for (const name of await ifThere(readdir(dir), [])) {
    if (!name.startsWith(".")) noted.push(join(root, await readFile(join(dir, name), "utf-8")));
  }
  const projects = new Set<string>();
  for (const project of [projectDir, root, ...noted]) {
    // One that is gone has no build, and one by two names is asked once.
    const at = await ifThere(realpath(project), undefined);
    if (at !== undefined) projects.add(at);
  }
  return [...projects].some((project) => collectLiveLocks(locksDirOf(resolveHenchPaths(project).henchDir)).length > 0);
}

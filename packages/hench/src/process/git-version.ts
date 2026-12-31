/**
 * Files as git would write them in the folder, with its filters, its line ends
 * and the attributes that count there, written somewhere else.
 *
 * @module hench/process/git-version
 */

import { copyFile, lstat, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { execStdout } from "./exec.js";
import { execCheckedGit } from "./git-mutation.js";
import { gitDirOf } from "./unsaved-copy.js";
import { LIST_BUFFER } from "./unsaved-files.js";

/** A filter is a program of the person's, and may be run once for each file. */
const GIT_TIMEOUT = 600_000;

/**
 * Settings with which git runs its filters in the folder `NDX_TOP` names, as it
 * does when that is its work tree. With `strict` git fails when one of them
 * does; without, it writes the file as it is in git.
 */
async function filtersAtTop(projectDir: string, strict: boolean): Promise<string[]> {
  const listed = await execStdout(
    "git", ["config", "-z", "--get-regexp", "^filter\\..*\\.(smudge|process)$"], { cwd: projectDir, timeout: GIT_TIMEOUT },
  );
  const commands = new Map<string, string>();
  for (const line of listed.split("\0").filter(Boolean)) {
    const [key, ...command] = line.split("\n");
    commands.set(key!, command.join("\n"));
  }
  return [...commands].filter(([, command]) => command !== "").flatMap(([key, command]) => [
    "-c", `${key}=cd "$NDX_TOP" && unset GIT_WORK_TREE && ${command}`,
    ...(strict ? ["-c", `${key.replace(/\w+$/, "required")}=true`] : []),
  ]);
}

export interface GitVersion {
  projectDir: string;
  root: string;
  /** An empty folder to write them in. */
  into: string;
  /** Names the index that says which version of each it is; one of ours, since it is changed here. */
  env: NodeJS.ProcessEnv;
  noHooks: string;
  paths: readonly string[];
  /** Files with attributes that count as they are in the folder, and not as the index has them. */
  attributes: readonly string[];
  /** Fail when a filter does. */
  strict: boolean;
}

export async function writeGitVersion(
  { projectDir, root, into, env, noHooks, paths, attributes, strict }: GitVersion,
): Promise<void> {
  const git = (cwd: string, args: string[], input: readonly string[], more: NodeJS.ProcessEnv = {}) => execCheckedGit(
    cwd, args, GIT_TIMEOUT, { ...env, ...more }, { hooksPath: noHooks, maxBuffer: LIST_BUFFER, input: input.map((path) => `${path}\0`).join("") },
  );
  // Git reads attributes from its index first, and from the folder only what the index has none of.
  if (attributes.length > 0) await git(root, ["update-index", "--force-remove", "-z", "--stdin"], attributes);
  const standIns: string[] = [];
  for (const path of attributes) {
    if (!(await lstat(join(root, path)).catch(() => undefined))?.isFile()) continue;
    await mkdir(dirname(join(into, path)), { recursive: true });
    await copyFile(join(root, path), join(into, path));
    standIns.push(join(into, path));
  }
  await git(into, [...await filtersAtTop(projectDir, strict), "checkout-index", "-f", "-z", "--stdin"], paths, {
    GIT_DIR: await gitDirOf(projectDir), GIT_WORK_TREE: into, NDX_TOP: root,
  });
  for (const path of standIns) await rm(path);
}

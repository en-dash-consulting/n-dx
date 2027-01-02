/**
 * The version of a file somebody was about to save, kept in git's own store
 * before the project's hooks run, and put back when one of them changed it.
 *
 * @module hench/process/save-files-back
 */

import { randomUUID } from "node:crypto";
import { chmod, copyFile, lstat, mkdir, readFile, readlink, rename, rm, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { execCheckedGit, NO_HOOKS } from "./git-mutation.js";
import { entryAt } from "./savable-files.js";
import { FilesNotSaved, type FileVersion } from "./save-point-refusal.js";
import { aloneInFolder, placeIn } from "./save-points.js";
import { withScratchIndex } from "./scratch-index.js";
import { ABSENT } from "./tree-files.js";
import { gitDirOf } from "./unsaved-copy.js";
import { hashFile, isBehindLink, UnsavedFilesUnreadableError } from "./unsaved-files.js";

const GIT_TIMEOUT = 120_000;

export type FileToPutBack = Pick<FileVersion, "path" | "fingerprint"> & { mine: string };

/** `ABSENT` for one that is gone, and for a folder. One that can't be read is named by its path in the project. */
export async function fingerprintAt(root: string, trackMode: boolean, path: string): Promise<string> {
  const there = await entryAt(root, path);
  if (!there || there.isDirectory()) return ABSENT;
  return hashFile(join(root, path), trackMode).catch((err: unknown) => {
    throw err instanceof UnsavedFilesUnreadableError ? new UnsavedFilesUnreadableError([path], err.cause) : err;
  });
}

/** Whether a name is one of a file in the repository, and not of git's own. */
const isInside = (path: string): boolean => !path.includes("\0")
  && path.split("/").every((part) => part !== "" && part !== "." && part !== ".." && part.toLowerCase() !== ".git");

export function refuseNames(files: readonly Pick<FileVersion, "path">[]): void {
  const odd = files.filter(({ path }) => !isInside(path)).map(({ path }) => path);
  if (odd.length > 0) throw new FilesNotSaved("usage", "These are not files of this project.", odd);
  if (files.length === 0) throw new FilesNotSaved("usage", "No file was named.");
  if (new Set(files.map(({ path }) => path)).size < files.length) throw new FilesNotSaved("usage", "A file was named twice.");
}

/**
 * Keep the bytes of a file in git's store, and answer what it takes to put them
 * back. Git removes what nothing names after two weeks, unless it is set otherwise.
 */
export async function keepVersion(root: string, path: string): Promise<string> {
  const absPath = join(root, path), entry = await lstat(absPath);
  const isLink = entry.isSymbolicLink();
  const { stdout } = await execCheckedGit(
    root, ["hash-object", "-w", ...(isLink ? ["--stdin"] : ["--no-filters", "--", path])], GIT_TIMEOUT, undefined,
    { hooksPath: NO_HOOKS, ...(isLink ? { input: await readlink(absPath) } : {}) },
  );
  return `${isLink ? "link" : (entry.mode & 0o777).toString(8)}:${stdout.trim()}`;
}

/**
 * Put the version of each file back that a hook changed when it was to be
 * saved, and save nothing. Only while every file is as the hook left it.
 */
export async function putMineBack(projectDir: string, files: readonly FileToPutBack[]): Promise<{ files: string[] }> {
  refuseNames(files);
  const kept = files.map(({ path, mine }) => {
    const [, mode, object] = /^(link|[0-7]{1,3}):([0-9a-f]{40,64})$/.exec(mine) ?? [];
    if (!object) throw new FilesNotSaved("usage", "This is not the id of a version n-dx kept.", [path]);
    return { path, mode: mode!, object };
  });
  return aloneInFolder(projectDir, async () => {
    const { root, trackMode } = await placeIn(projectDir);
    const now: FileVersion[] = [], changed: string[] = [];
    for (const { path, fingerprint } of files) {
      now.push({ path, fingerprint: await fingerprintAt(root, trackMode, path) });
      // Behind a link, "nothing there" says nothing of where it would be written.
      if (now.at(-1)!.fingerprint !== fingerprint || await isBehindLink(root, path)) changed.push(path);
    }
    if (changed.length > 0) throw new FilesNotSaved("changed-since", "These files changed since.", changed, now);

    return withScratchIndex(projectDir, async ({ index, env, noHooks }) => {
      const into = dirname(index), gitDir = await gitDirOf(projectDir);
      const ready: Array<{ path: string; from: string; mode: string }> = [];
      for (const { path, mode, object } of kept) {
        // Git writes the bytes as they are to a file in the folder it is told to work in.
        const { stdout } = await execCheckedGit(
          into, ["unpack-file", object], GIT_TIMEOUT, { ...env, GIT_DIR: gitDir, GIT_WORK_TREE: into }, { hooksPath: noHooks },
        ).catch((err: unknown) => {
          throw new FilesNotSaved("not-found", "Git does not have this version anymore.", [path], now, err);
        });
        ready.push({ path, mode, from: join(into, stdout.trim()) });
      }
      for (const { path, mode, from } of ready) await write(join(root, path), from, mode);
      return { files: files.map(({ path }) => path) };
    });
  });
}

/** Written beside it first, so the file is never half there. */
async function write(absPath: string, from: string, mode: string): Promise<void> {
  const beside = join(dirname(absPath), `.${randomUUID()}.part`);
  await mkdir(dirname(absPath), { recursive: true });
  try {
    if (mode === "link") {
      await symlink(await readFile(from), beside);
    } else {
      await copyFile(from, beside);
      await chmod(beside, parseInt(mode, 8));
    }
    await rename(beside, absPath);
  } finally {
    await rm(beside, { force: true });
  }
}

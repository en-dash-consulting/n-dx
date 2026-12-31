/**
 * What git ignored when a `--keep-unsaved` run started. Such a file can hold a
 * password: it is never committed, and it is never copied. One the build
 * changed is only named, since builds write ignored files all the time.
 *
 * @module hench/process/unsaved-ignored
 */

import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isHenchRuntimeArtifact, repoRelativePrefix } from "../store/artifacts.js";
import { execCheckedGit } from "./git-mutation.js";
import { ABSENT, readTreeFacts } from "./tree-files.js";

const GIT_TIMEOUT = 60_000;
const LIST_BUFFER = 64 * 1024 * 1024;
/** Files up to this size are told apart by their bytes, larger ones by size and time. */
const HASH_LIMIT = 1024 * 1024;

export interface IgnoredAtStart {
  /** Ignored files outside ignored folders, each with a print of what it held. */
  files: Map<string, string>;
  /** Ignored folders, with a trailing slash. What is in them is not listed. */
  folders: string[];
}

/** What a file holds, for telling later whether it changed. Memory only. */
async function print(absPath: string): Promise<string> {
  try {
    const entry = await lstat(absPath);
    if (entry.isFile() && entry.size <= HASH_LIMIT) {
      return createHash("sha256").update(await readFile(absPath)).digest("hex");
    }
    return `${entry.size}:${entry.mtimeMs}`;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? ABSENT : "unread";
  }
}

/** Read what git ignores now, n-dx's own files (`isOwn` among them) left out. */
export async function readIgnored(projectDir: string, isOwn: (path: string) => boolean): Promise<IgnoredAtStart> {
  const ignored: IgnoredAtStart = { files: new Map(), folders: [] };
  const { root, inRepository } = await readTreeFacts(projectDir);
  if (!inRepository) return ignored;
  // `matching`: a folder a pattern names is one line, a file a pattern names is its own.
  const { stdout } = await execCheckedGit(
    projectDir, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=matching", "--no-renames"],
    GIT_TIMEOUT, undefined, { maxBuffer: LIST_BUFFER },
  );
  const prefix = await repoRelativePrefix(projectDir);
  for (const line of stdout.split("\0")) {
    if (!line.startsWith("!! ")) continue;
    const path = line.slice(3);
    if (isHenchRuntimeArtifact(path, prefix) || isOwn(path)) continue;
    if (path.endsWith("/")) ignored.folders.push(path);
    else ignored.files.set(path, await print(join(root, path)));
  }
  return ignored;
}

/** Whether git ignored `path` at the start, itself or by the folder it is in. */
export function wasIgnored(ignored: IgnoredAtStart, path: string): boolean {
  return ignored.files.has(path)
    || ignored.folders.some((folder) => path.startsWith(folder) || path === folder.slice(0, -1));
}

/** The ignored files that are not as they were, now recorded as they are, so each change is told once. */
export async function takeChangedIgnored(projectDir: string, ignored: IgnoredAtStart): Promise<string[]> {
  if (ignored.files.size === 0) return [];
  const { root } = await readTreeFacts(projectDir);
  const changed: string[] = [];
  for (const [path, before] of ignored.files) {
    const now = await print(join(root, path));
    if (now === before) continue;
    changed.push(path);
    ignored.files.set(path, now);
  }
  return changed;
}

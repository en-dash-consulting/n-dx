/**
 * What git ignored when a `--keep-unsaved` run started. Such a file can hold a
 * password: it is never committed, and it is never copied. One the build
 * changed is only named, since builds write ignored files all the time, and so
 * is an ignored folder that is gone. What is inside one is not looked at: it can
 * be all of `node_modules`, or folders others write to.
 *
 * @module hench/process/unsaved-ignored
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isHenchRuntimeArtifact, repoRelativePrefix } from "../store/artifacts.js";
import { execCheckedGit, NO_HOOKS } from "./git-mutation.js";
import { ABSENT, readTreeFacts } from "./tree-files.js";
import { readIndexEntries } from "./unsaved-files.js";

const GIT_TIMEOUT = 60_000;
const LIST_BUFFER = 64 * 1024 * 1024;
/** Files up to this size are told apart by their bytes, larger ones by size and time. */
const HASH_LIMIT = 1024 * 1024;
const EMPTY = createHash("sha256").digest("hex");

export interface IgnoredAtStart {
  /** Ignored files outside ignored folders, each with a print of what it held. */
  files: Map<string, string>;
  /** The same prints, never brought up to date, to know a renamed one by. */
  atStart: ReadonlyMap<string, string>;
  /** Ignored folders, with a trailing slash. What is in them is not listed. */
  folders: string[];
  /** Those of {@link folders} already told as gone. */
  gone: Set<string>;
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
  const files = new Map<string, string>();
  const ignored: IgnoredAtStart = { files, atStart: files, folders: [], gone: new Set() };
  const { root, inRepository } = await readTreeFacts(projectDir);
  if (!inRepository) return ignored;
  // `matching`: a folder a pattern names is one line, a file a pattern names is its own.
  const { stdout } = await execCheckedGit(
    projectDir, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=matching", "--no-renames"],
    GIT_TIMEOUT, { ...process.env, GIT_OPTIONAL_LOCKS: "0" }, { hooksPath: NO_HOOKS, maxBuffer: LIST_BUFFER },
  );
  const prefix = await repoRelativePrefix(projectDir);
  const paths = stdout.split("\0").filter((line) => line.startsWith("!! ")).map((line) => line.slice(3));
  for (const path of [...paths, ...await listIgnoredInSubmodules(root)]) {
    if (isHenchRuntimeArtifact(path, prefix) || isOwn(path)) continue;
    if (path.endsWith("/")) ignored.folders.push(path);
    else files.set(path, await print(join(root, path)));
  }
  return { ...ignored, atStart: new Map(files) };
}

/**
 * What the submodules that are checked out ignore. Not `git status` there, which
 * runs a program its own config can name.
 */
async function listIgnoredInSubmodules(root: string): Promise<string[]> {
  const found: string[] = [];
  for (const [path, { index }] of await readIndexEntries(root)) {
    const dir = join(root, path);
    if (!index.startsWith("160000 ") || !existsSync(join(dir, ".git"))) continue;
    const { stdout } = await execCheckedGit(
      dir, ["-c", "core.fsmonitor=false", "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"],
      GIT_TIMEOUT, undefined, { hooksPath: NO_HOOKS, maxBuffer: LIST_BUFFER },
    );
    found.push(...stdout.split("\0").filter(Boolean).map((inside) => `${path}/${inside}`));
  }
  return found;
}

/** Whether git ignored `path` at the start, itself or by the folder it is in. */
export function wasIgnored(ignored: Pick<IgnoredAtStart, "files" | "folders">, path: string): boolean {
  return ignored.files.has(path)
    || ignored.folders.some((folder) => path.startsWith(folder) || path === folder.slice(0, -1));
}

/**
 * The ignored file whose content `path` holds now, as a rename or a copy of it
 * does; undefined for none, and for an empty file, which many are.
 */
export async function sameAsIgnored(root: string, ignored: IgnoredAtStart, path: string): Promise<string | undefined> {
  if (ignored.files.size === 0) return undefined;
  const now = await print(join(root, path));
  if (now === ABSENT || now === "unread" || now === EMPTY) return undefined;
  for (const [original, before] of ignored.atStart) if (before === now) return original;
  return undefined;
}

/** The ignored files that are not as they were and the ignored folders that are gone, each told once. */
export async function takeChangedIgnored(projectDir: string, ignored: IgnoredAtStart): Promise<string[]> {
  if (ignored.files.size === 0 && ignored.folders.length === 0) return [];
  const { root } = await readTreeFacts(projectDir);
  const changed: string[] = [];
  for (const [path, before] of ignored.files) {
    const now = await print(join(root, path));
    if (now === before) continue;
    changed.push(path);
    ignored.files.set(path, now);
  }
  for (const folder of ignored.folders) {
    if (ignored.gone.has(folder) || await lstat(join(root, folder)).then(() => true, () => false)) continue;
    changed.push(folder);
    ignored.gone.add(folder);
  }
  return changed;
}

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
import { getCurrentHead } from "./exec.js";
import { execCheckedGit, NO_HOOKS } from "./git-mutation.js";
import { ABSENT, readTreeFacts } from "./tree-files.js";
import { readCommitEntries, readIndexEntries, readList } from "./unsaved-files.js";

const GIT_TIMEOUT = 60_000;
const LIST_BUFFER = 64 * 1024 * 1024;
/** Files up to this size are told apart by their bytes, larger ones by size and time. */
const HASH_LIMIT = 1024 * 1024;
/** Shorter contents, such as `{}`, are in many files and say nothing about where they come from. */
const SHORTEST_KNOWN = 8;

type ObjectFormat = "sha1" | "sha256";

export interface IgnoredAtStart {
  /** Ignored files outside ignored folders, each with a print of what it held. */
  files: Map<string, string>;
  /**
   * The ignored file a git object holds the content of, to know one by that was
   * moved, copied or committed. Never brought up to date. What the project had
   * committed already is left out: `.env` may be the same as `.env.example`.
   */
  held: ReadonlyMap<string, string>;
  /** How git names objects here. */
  format: ObjectFormat;
  /** Ignored folders, with a trailing slash. What is in them is not listed. */
  folders: string[];
  /** Those of {@link folders} already told as gone. */
  gone: Set<string>;
}

/** The id git gives an object that holds `content`. */
const objectId = (content: Buffer, format: ObjectFormat): string =>
  createHash(format).update(`blob ${content.length}\0`).update(content).digest("hex");

/** What a file holds, as the bytes of a small one, or words that are the same for as long as it does not change. */
async function readContent(absPath: string): Promise<Buffer | string> {
  try {
    const entry = await lstat(absPath);
    return entry.isFile() && entry.size <= HASH_LIMIT ? await readFile(absPath) : `${entry.size}:${entry.mtimeMs}`;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? ABSENT : "unread";
  }
}

/** For telling later whether a file changed: the object id of a small one. */
async function print(absPath: string, format: ObjectFormat): Promise<string> {
  const content = await readContent(absPath);
  return typeof content === "string" ? content : objectId(content, format);
}

/** The objects a commit of `content` can become: git may change its line ends. */
function objectsOf(content: Buffer, format: ObjectFormat): string[] {
  const plain = Buffer.from(content.toString("latin1").replaceAll("\r\n", "\n"), "latin1");
  return [...new Set([objectId(content, format), objectId(plain, format)])];
}

/** Read what git ignores now, n-dx's own files (`isOwn` among them) left out. */
export async function readIgnored(projectDir: string, isOwn: (path: string) => boolean): Promise<IgnoredAtStart> {
  const files = new Map<string, string>();
  const held = new Map<string, string>();
  const ignored: IgnoredAtStart = { files, held, format: "sha1", folders: [], gone: new Set() };
  const { root, inRepository } = await readTreeFacts(projectDir);
  if (!inRepository) return ignored;
  // `matching`: a folder a pattern names is one line, a file a pattern names is its own.
  const { stdout } = await execCheckedGit(
    projectDir, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=matching", "--no-renames"],
    GIT_TIMEOUT, { ...process.env, GIT_OPTIONAL_LOCKS: "0" }, { hooksPath: NO_HOOKS, maxBuffer: LIST_BUFFER },
  );
  const prefix = await repoRelativePrefix(projectDir);
  const format = await execCheckedGit(root, ["rev-parse", "--show-object-format"], GIT_TIMEOUT, undefined, { hooksPath: NO_HOOKS });
  if (format.stdout.trim() === "sha256") ignored.format = "sha256";
  const paths = stdout.split("\0").filter((line) => line.startsWith("!! ")).map((line) => line.slice(3));
  const committed = new Set([...(await readCommitEntries(root, getCurrentHead(root))).values()].map((entry) => entry.split(" ")[1]!));
  for (const path of [...paths, ...await listIgnoredInSubmodules(root)]) {
    if (isHenchRuntimeArtifact(path, prefix) || isOwn(path)) continue;
    if (path.endsWith("/")) ignored.folders.push(path);
    else {
      const content = await readContent(join(root, path));
      files.set(path, typeof content === "string" ? content : objectId(content, ignored.format));
      if (typeof content === "string" || content.length < SHORTEST_KNOWN) continue;
      const objects = objectsOf(content, ignored.format);
      if (objects.some((object) => committed.has(object))) continue;
      for (const object of objects) if (!held.has(object)) held.set(object, path);
    }
  }
  return ignored;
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

/** The ignored file whose content `path` holds now, as a rename or a copy of it does; undefined for none. */
export async function sameAsIgnored(root: string, ignored: IgnoredAtStart, path: string): Promise<string | undefined> {
  return ignored.held.size === 0 ? undefined : ignored.held.get(await print(join(root, path), ignored.format));
}

/** A path a commit gave another content, the object with it, and the commit. */
export interface CommittedObject {
  commit: string;
  path: string;
  object: string;
}

/**
 * Everything the commits since `startHead` hold, also what a later one took out
 * again: it stays in the history, and goes along with a push.
 */
export async function objectsCommittedSince(projectDir: string, startHead: string | undefined): Promise<CommittedObject[]> {
  const head = getCurrentHead(projectDir);
  if (!head || head === startHead) return [];
  const found: CommittedObject[] = [];
  let commit = "";
  let object: string | undefined;
  for (const token of await readList(projectDir, [
    "log", "--format=%H", "--raw", "-z", "--no-abbrev", "--no-renames", "-m", "--root", startHead ? `${startHead}..HEAD` : "HEAD",
  ])) {
    // Each change is `:<mode> <mode> <object> <object> <letter>` and then its path.
    if (object !== undefined) {
      if (!/^0+$/.test(object)) found.push({ commit, path: token, object });
      object = undefined;
    } else if (/^\s*:/.test(token)) object = token.trim().split(" ")[3];
    else commit = token.trim();
  }
  return found;
}

/** The ignored files that are not as they were and the ignored folders that are gone, each told once. */
export async function takeChangedIgnored(projectDir: string, ignored: IgnoredAtStart): Promise<string[]> {
  if (ignored.files.size === 0 && ignored.folders.length === 0) return [];
  const { root } = await readTreeFacts(projectDir);
  const changed: string[] = [];
  for (const [path, before] of ignored.files) {
    const now = await print(join(root, path), ignored.format);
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

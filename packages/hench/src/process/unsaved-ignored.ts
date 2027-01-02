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
import { createReadStream, existsSync } from "node:fs";
import { lstat, readFile, readlink } from "node:fs/promises";
import { join } from "node:path";
import { isHenchRuntimeArtifact } from "../store/artifacts.js";
import { exec, getCurrentHead } from "./exec.js";
import { execCheckedGit, NO_HOOKS } from "./git-mutation.js";
import { readKnownPrefix, readKnownTree } from "./known-tree.js";
import { ABSENT } from "./tree-files.js";
import {
  isInnerRepository, readCommitEntries, readIndexEntries, UnsavedFilesUncheckedError, type RecordedEntry,
} from "./unsaved-files.js";
import { isTelling, objectId, objectsOfConverted, objectsWhenCommitted, readObjectFormat, type ObjectFormat } from "./unsaved-history.js";

const GIT_TIMEOUT = 60_000;
const LIST_BUFFER = 64 * 1024 * 1024;
/** Files up to this size are told apart by their bytes, larger ones by size and time. */
const HASH_LIMIT = 1024 * 1024;
const PIECE = 4 * 1024 * 1024;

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

/** What a file holds, as the bytes of a small one, or words that are the same for as long as it does not change. */
async function readContent(absPath: string): Promise<Buffer | string> {
  try {
    const entry = await lstat(absPath);
    return entry.isFile() && entry.size <= HASH_LIMIT ? await readFile(absPath) : `${entry.size}:${entry.mtimeMs}`;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? ABSENT : "unread";
  }
}

/** What to know a file by: the object id of a small one, for any other words that are no object's id. */
async function print(absPath: string, format: ObjectFormat): Promise<string> {
  const content = await readContent(absPath);
  return typeof content === "string" ? content : objectId(content, format);
}

/** The object id of a file of any size; for what is no file or cannot be read, words that are no object's id. */
export async function objectOf(absPath: string, format: ObjectFormat): Promise<string> {
  const content = await readContent(absPath);
  return typeof content === "string" ? (await objectsOfLarge(absPath, format))[0] ?? content : objectId(content, format);
}

/** The objects a commit of `content` can become: git may change its line ends. */
function objectsOf(content: Buffer, format: ObjectFormat): string[] {
  const plain = Buffer.from(content.toString("latin1").replaceAll("\r\n", "\n"), "latin1");
  return [...new Set([objectId(content, format), objectId(plain, format)])];
}

/** A file piece by piece. Large pieces: a very large file is read before the build starts. */
const readPieces = (absPath: string): AsyncIterable<Buffer> => createReadStream(absPath, { highWaterMark: PIECE });

/** The same with plain line ends. */
async function* readPlain(absPath: string): AsyncGenerator<Buffer> {
  let rest = "";
  for await (const piece of readPieces(absPath)) {
    const text = rest + piece.toString("latin1");
    // The line feed that belongs to it can be the first byte of the next piece.
    rest = text.endsWith("\r") ? "\r" : "";
    yield Buffer.from(text.slice(0, text.length - rest.length).replaceAll("\r\n", "\n"), "latin1");
  }
  yield Buffer.from(rest, "latin1");
}

/** {@link objectsOf} for a file too large to hold in memory; empty for what is no file or cannot be read. */
async function objectsOfLarge(absPath: string, format: ObjectFormat): Promise<string[]> {
  try {
    const entry = await lstat(absPath);
    if (!entry.isFile()) return [];
    const hash = createHash(format).update(`blob ${entry.size}\0`);
    let lineEnds = 0;
    let isText: boolean | undefined;
    let last: number | undefined;
    for await (const piece of readPieces(absPath)) {
      hash.update(piece);
      // Git leaves the line ends of a file with a zero byte near its start alone.
      isText ??= !piece.subarray(0, 8000).includes(0);
      if (!isText) continue;
      if (last === 0x0d && piece[0] === 0x0a) lineEnds++;
      for (let at = piece.indexOf("\r\n"); at !== -1; at = piece.indexOf("\r\n", at + 2)) lineEnds++;
      last = piece.at(-1);
    }
    const objects = [hash.digest("hex")];
    if (lineEnds > 0) {
      const plain = createHash(format).update(`blob ${entry.size - lineEnds}\0`);
      for await (const piece of readPlain(absPath)) plain.update(piece);
      objects.push(plain.digest("hex"));
    }
    return objects;
  } catch {
    return [];
  }
}

/** Those of `paths`, none of them in the index, that git ignores. */
async function ignoredAmong(root: string, paths: readonly string[], env: NodeJS.ProcessEnv): Promise<string[]> {
  // With the index git refuses a path in what is a submodule now, and takes a name with `[` or `*` for a pattern of tracked ones.
  const asked = await exec("git", ["check-ignore", "--no-index", "-z", "--stdin"], {
    cwd: root, timeout: GIT_TIMEOUT, maxBuffer: LIST_BUFFER, env: { ...env, GIT_OPTIONAL_LOCKS: "0" },
    // A `:` at the start would be read as pathspec magic. Git gives each path back as it was asked.
    input: paths.map((path) => `./${path}\0`).join(""),
  });
  // It ends with 1 when it ignores none of them.
  if (!asked.launched || (asked.exitCode !== 0 && asked.exitCode !== 1)) {
    throw new UnsavedFilesUncheckedError(asked.error ?? new Error(asked.stderr.trim()));
  }
  return asked.stdout.split("\0").filter(Boolean).map((path) => path.slice("./".length));
}

/** The objects a file or link can be committed as, filters left out. */
async function objectsIn(absPath: string, format: ObjectFormat): Promise<string[]> {
  if ((await lstat(absPath)).isSymbolicLink()) return [objectId(await readlink(absPath, { encoding: "buffer" }), format)];
  const content = await readContent(absPath);
  return typeof content === "string" ? objectsOfLarge(absPath, format) : objectsOf(content, format);
}

/**
 * `entries` with each file that was taken out of git, is ignored now and holds
 * something else than the last commit recorded as its staged removal only. What
 * git ignores can be a password, whichever order it came to that in. One that
 * holds what git has stays as it is; behind a filter that can't be said. So does
 * one that is `held`: n-dx has a copy of it as it is already, from when git did
 * not ignore it.
 */
export async function leaveOutIgnored(
  root: string, entries: readonly RecordedEntry[], env: NodeJS.ProcessEnv = process.env,
  held: (entry: RecordedEntry) => boolean = () => false,
): Promise<RecordedEntry[]> {
  // One that is there and not ignored is listed as new as well, and `unstaged` says so.
  const left = entries.filter((entry) => entry.staged && !entry.unstaged && /^0+ 0+$/.test(entry.index)
    && entry.file !== ABSENT && !isInnerRepository(entry) && !held(entry)).map(({ path }) => path);
  const ignored = left.length > 0 ? await ignoredAmong(root, left, env) : [];
  if (ignored.length === 0) return [...entries];
  const format = await readObjectFormat(root);
  const committed = await readCommitEntries(root, getCurrentHead(root));
  const differ = new Set<string>();
  for (const path of ignored) {
    const object = committed.get(path)?.split(" ")[1];
    if (object === undefined || !(await objectsIn(join(root, path), format)).includes(object)) differ.add(path);
  }
  return entries.map((entry) => (differ.has(entry.path)
    ? { path: entry.path, file: ABSENT, index: entry.index, ignored: true, staged: true, unstaged: false } : entry));
}

/** Read what git ignores now, n-dx's own files (`isOwn` among them) left out. */
export async function readIgnored(projectDir: string, isOwn: (path: string) => boolean): Promise<IgnoredAtStart> {
  const files = new Map<string, string>();
  const held = new Map<string, string>();
  const ignored: IgnoredAtStart = { files, held, format: "sha1", folders: [], gone: new Set() };
  const { root, inRepository } = await readKnownTree(projectDir);
  if (!inRepository) return ignored;
  // `matching`: a folder a pattern names is one line, a file a pattern names is its own.
  const { stdout } = await execCheckedGit(
    projectDir, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=matching", "--no-renames"],
    GIT_TIMEOUT, { ...process.env, GIT_OPTIONAL_LOCKS: "0" }, { hooksPath: NO_HOOKS, maxBuffer: LIST_BUFFER },
  );
  const prefix = await readKnownPrefix(projectDir);
  ignored.format = await readObjectFormat(root);
  const paths = stdout.split("\0").filter((line) => line.startsWith("!! ")).map((line) => line.slice(3));
  const committed = new Set([...(await readCommitEntries(root, getCurrentHead(root))).values()].map((entry) => entry.split(" ")[1]!));
  const inRoot = new Set(paths);
  const known: string[] = [];
  const large: string[] = [];
  for (const path of [...paths, ...await listIgnoredInSubmodules(root)]) {
    if (isHenchRuntimeArtifact(path, prefix) || isOwn(path)) continue;
    if (path.endsWith("/")) ignored.folders.push(path);
    else {
      const content = await readContent(join(root, path));
      files.set(path, typeof content === "string" ? content : objectId(content, ignored.format));
      if (typeof content !== "string" && !isTelling(content)) continue;
      const objects = typeof content === "string"
        ? await objectsOfLarge(join(root, path), ignored.format)
        : objectsOf(content, ignored.format);
      if (objects.length === 0 || objects.some((object) => committed.has(object))) continue;
      for (const object of objects) if (!held.has(object)) held.set(object, path);
      if (inRoot.has(path)) (typeof content === "string" ? large : known).push(path);
    }
  }
  // Under a name of the same kind a filter can change what a commit holds of it.
  const filtered = [
    ...await objectsWhenCommitted(root, known, ignored.format),
    // Git can run out of time on very large ones, and that is no reason not to start.
    ...await objectsOfConverted(root, large, ignored.format).catch(() => new Map<string, string>()),
  ];
  for (const [object, path] of filtered) {
    if (!held.has(object) && !committed.has(object)) held.set(object, path);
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

/** The ignored files that are not as they were and the ignored folders that are gone, each told once. */
export async function takeChangedIgnored(projectDir: string, ignored: IgnoredAtStart): Promise<string[]> {
  if (ignored.files.size === 0 && ignored.folders.length === 0) return [];
  const { root } = await readKnownTree(projectDir);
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

/**
 * Reading what files git ignores hold, as the git objects a commit of it would
 * have: single files of any size, and the files of whole folders within bounds.
 * Nothing here writes, and no git runs.
 *
 * @module hench/process/ignored-contents
 */

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir, readFile, readlink } from "node:fs/promises";
import { join } from "node:path";
import type { IgnoredUnchecked } from "../schema/index.js";
import { ABSENT } from "./tree-files.js";
import { isTelling, objectId, type ObjectFormat } from "./unsaved-history.js";

/** Files up to this size are told apart by their bytes, larger ones by size and time. */
const HASH_LIMIT = 1024 * 1024;
const PIECE = 4 * 1024 * 1024;
/** How many files are asked for their size at a time. */
const AT_ONCE = 64;
/** How many files are read at a time; each can be as large as the limit for one. */
const READERS = 8;

/** How much of the ignored folders is read. */
export interface ReadingLimits {
  /** Files listed in all. */
  files: number;
  /** Size of one file that is read. */
  fileBytes: number;
  /** Bytes read in all. */
  bytes: number;
}
export const READING_LIMITS: ReadingLimits = { files: 200_000, fileBytes: 16 * 1024 * 1024, bytes: 256 * 1024 * 1024 };

/** Folders with installed packages: very many files, and none of them the person's own. */
const PACKAGE_FOLDERS = new Set(["node_modules", "site-packages"]);

/** What changes when somebody writes a file. */
export interface Stamp {
  size: number;
  mtimeMs: number;
  ctimeMs: number;
}
export const isSameStamp = (a: Stamp, b: Stamp): boolean =>
  a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;

/** What could not be read or compared, by path, a folder with a trailing slash. */
export type Unchecked = Map<string, IgnoredUnchecked["why"]>;

const isGone = (err: unknown): boolean => ["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "");

/** What a file holds, as the bytes of a small one, or words that are the same for as long as it does not change. */
export async function readContent(absPath: string): Promise<Buffer | string> {
  try {
    const entry = await lstat(absPath);
    return entry.isFile() && entry.size <= HASH_LIMIT ? await readFile(absPath) : `${entry.size}:${entry.mtimeMs}`;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? ABSENT : "unread";
  }
}

/** The object id of a file of any size, and of a link; for what is neither or cannot be read, words that are no object's id. */
export async function objectOf(absPath: string, format: ObjectFormat): Promise<string> {
  const content = await readContent(absPath);
  if (typeof content !== "string") return objectId(content, format);
  const target = await readlink(absPath, { encoding: "buffer" }).catch(() => undefined);
  return target ? objectId(target, format) : (await objectsOfLarge(absPath, format))?.[0] ?? content;
}

/** The objects a commit of `content` can become: git may change its line ends. */
export function objectsOf(content: Buffer, format: ObjectFormat): string[] {
  const object = objectId(content, format);
  if (!content.includes("\r\n")) return [object];
  return [object, objectId(Buffer.from(content.toString("latin1").replaceAll("\r\n", "\n"), "latin1"), format)];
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

/** {@link objectsOf} for a file too large to hold in memory; empty for what is no file, undefined for one that cannot be read. */
export async function objectsOfLarge(absPath: string, format: ObjectFormat): Promise<string[] | undefined> {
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
  } catch (err) {
    return isGone(err) ? [] : undefined;
  }
}

/**
 * The files in ignored `folders`, by repository path. Links are not followed.
 * Folders with installed packages and repositories of their own are left out,
 * and so is what `isLeftOut` says. What cannot be listed goes into `unchecked`.
 */
export async function listFolders(
  root: string, folders: readonly string[], isLeftOut: (path: string) => boolean, limit: number, unchecked: Unchecked,
): Promise<string[]> {
  const files: string[] = [];
  for (const top of folders) {
    if (top.split("/").some((name) => PACKAGE_FOLDERS.has(name))) continue;
    const open = [top];
    for (let folder = open.pop(); folder !== undefined; folder = open.pop()) {
      const entries = await readdir(join(root, folder), { withFileTypes: true }).catch((err: unknown) => {
        // As in `stampFiles`: a name that is no UTF-8 cannot be asked for.
        if (!isGone(err) || folder!.includes("�")) unchecked.set(folder!, "unreadable");
        return [];
      });
      const names = new Set(entries.map(({ name }) => name));
      // The second is one without a working folder.
      if (names.has(".git") || ["HEAD", "objects", "refs"].every((name) => names.has(name))) continue;
      for (const entry of entries) {
        const path = folder + entry.name;
        if (entry.isDirectory()) {
          if (!PACKAGE_FOLDERS.has(entry.name) && !isLeftOut(`${path}/`)) open.push(`${path}/`);
        } else if ((entry.isFile() || entry.isSymbolicLink()) && !isLeftOut(path)) {
          if (files.length >= limit) {
            unchecked.set(top, "too-many");
            open.length = 0;
            break;
          }
          files.push(path);
        }
      }
    }
  }
  return files;
}

export interface StampedFile {
  path: string;
  stamp: Stamp;
  isLink: boolean;
}

/** Size and times of each of `paths` that is a file or a link. */
export async function stampFiles(root: string, paths: readonly string[], unchecked: Unchecked): Promise<StampedFile[]> {
  const files: StampedFile[] = [];
  for (let at = 0; at < paths.length; at += AT_ONCE) {
    const found = await Promise.all(paths.slice(at, at + AT_ONCE).map(async (path): Promise<StampedFile | undefined> => {
      try {
        const entry = await lstat(join(root, path));
        if (!entry.isFile() && !entry.isSymbolicLink()) return undefined;
        const { size, mtimeMs, ctimeMs } = entry;
        return { path, stamp: { size, mtimeMs, ctimeMs }, isLink: entry.isSymbolicLink() };
      } catch (err) {
        // A name that is no UTF-8 cannot be asked for; any other that is gone was deleted this moment.
        if (!isGone(err) || path.includes("�")) unchecked.set(path, "unreadable");
        return undefined;
      }
    }));
    for (const file of found) if (file) files.push(file);
  }
  return files;
}

/**
 * The objects each file holds, the smallest files first. Undefined for one past
 * `limits`; empty for content that says nothing, and for a file nobody can read.
 */
export async function readFiles(
  root: string, files: readonly StampedFile[], format: ObjectFormat, limits: ReadingLimits, unchecked: Unchecked,
): Promise<Map<string, string[] | undefined>> {
  const objects = new Map<string, string[] | undefined>();
  const within: StampedFile[] = [];
  let bytes = 0;
  for (const file of [...files].sort((a, b) => a.stamp.size - b.stamp.size)) {
    const { size } = file.stamp;
    if (size > limits.fileBytes || bytes + size > limits.bytes) {
      objects.set(file.path, undefined);
      continue;
    }
    bytes += size;
    within.push(file);
  }
  const read = async ({ path, isLink }: StampedFile): Promise<void> => {
    try {
      const content = isLink ? await readlink(join(root, path), { encoding: "buffer" }) : await readFile(join(root, path));
      objects.set(path, !isTelling(content) ? [] : isLink ? [objectId(content, format)] : objectsOf(content, format));
    } catch (err) {
      if (!isGone(err)) unchecked.set(path, "unreadable");
      objects.set(path, []);
    }
  };
  // Several at a time: a disk takes far longer to find many small files than to read them.
  const waiting = within.values();
  await Promise.all(Array.from({ length: READERS }, async () => { for (const file of waiting) await read(file); }));
  return objects;
}

/**
 * Reading what files git ignores hold, as the git objects a commit of it would
 * have: single files of any size, and the files of whole folders within bounds.
 * Nothing here writes, and no git runs.
 *
 * @module hench/process/ignored-contents
 */

import { createHash } from "node:crypto";
import { constants, createReadStream, type Stats } from "node:fs";
import { access, lstat, readdir, readFile, readlink, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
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
const isSameStamp = (a: Stamp | undefined, b: Stamp | undefined): boolean =>
  a?.size === b?.size && a?.mtimeMs === b?.mtimeMs && a?.ctimeMs === b?.ctimeMs;
const stampOf = ({ size, mtimeMs, ctimeMs }: Stamp): Stamp => ({ size, mtimeMs, ctimeMs });

/** When a path was last written, and for a link the file it leads to. */
export interface Stamps {
  /** Of the file itself, or of the one a link leads to; undefined for a link to none that counts. */
  file?: Stamp;
  /** Of the link itself; undefined for a file. */
  link?: Stamp;
}
export const areSameStamps = (a: Stamps, b: Stamps): boolean => isSameStamp(a.file, b.file) && isSameStamp(a.link, b.link);

/** What could not be read or compared, by path, a folder with a trailing slash. */
export type Unchecked = Map<string, IgnoredUnchecked["why"]>;

/** The last is a link that leads to itself. */
const isGone = (err: unknown): boolean =>
  ["ENOENT", "ENOTDIR", "ELOOP"].includes((err as NodeJS.ErrnoException).code ?? "");

/**
 * What a file holds, as the bytes of a small one, or words that are the same
 * for as long as it does not change.
 *
 * @param look With `stat` it is the file a link leads to.
 */
export async function readContent(absPath: string, look: (path: string) => Promise<Stats> = lstat): Promise<Buffer | string> {
  try {
    const entry = await look(absPath);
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

/** {@link objectsOf} for a file of any size, read through a link; empty for what is no file, undefined for one that cannot be read. */
export async function objectsOfFile(absPath: string, format: ObjectFormat): Promise<string[] | undefined> {
  const content = await readContent(absPath, stat);
  return typeof content === "string" ? objectsOfLarge(absPath, format) : objectsOf(content, format);
}

/** Those of `paths` that are regular files n-dx may read, by themselves or as what a link leads to. */
export async function readableFiles(
  root: string, paths: readonly string[], look: (path: string) => Promise<Stats>,
): Promise<string[]> {
  const files: string[] = [];
  for (const path of paths) {
    const absPath = join(root, path);
    const isFile = await look(absPath).then((entry) => entry.isFile(), () => false);
    if (isFile && await access(absPath, constants.R_OK).then(() => true, () => false)) files.push(path);
  }
  return files;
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

/** {@link objectsOfFile} for one too large to hold in memory. */
export async function objectsOfLarge(absPath: string, format: ObjectFormat): Promise<string[] | undefined> {
  try {
    const entry = await stat(absPath);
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

export interface StampedFile extends Stamps {
  path: string;
}

/**
 * The stamp of the file a link leads to. Undefined for anything that is no
 * regular file, and for a file of the project git does not ignore: that one has
 * its own rules, also when a link leads to it.
 */
async function stampThrough(absPath: string, realRoot: string, isIgnored: (path: string) => boolean): Promise<Stamp | undefined> {
  try {
    const entry = await stat(absPath);
    if (!entry.isFile()) return undefined;
    const path = relative(realRoot, await realpath(absPath));
    const names = path.split(sep);
    // Git's own files are none of the project's. On Windows, one on another drive has an absolute path here.
    const isOfProject = names[0] !== ".." && !isAbsolute(path) && !names.includes(".git");
    return isOfProject && !isIgnored(names.join("/")) ? undefined : stampOf(entry);
  } catch (err) {
    if (isGone(err)) return undefined;
    throw err;
  }
}

/**
 * Size and times of each of `paths` that is a file or a link.
 *
 * @param isIgnored Whether git ignores a path of the project, for what links lead to.
 */
export async function stampFiles(
  root: string, paths: readonly string[], isIgnored: (path: string) => boolean, unchecked: Unchecked,
): Promise<StampedFile[]> {
  const files: StampedFile[] = [];
  const realRoot = await realpath(root);
  const stampOne = async (path: string): Promise<StampedFile | undefined> => {
    const absPath = join(root, path);
    const entry = await lstat(absPath);
    if (entry.isFile()) return { path, file: stampOf(entry) };
    if (!entry.isSymbolicLink()) return undefined;
    const file = await stampThrough(absPath, realRoot, isIgnored).catch(() => {
      // Its own text still counts.
      unchecked.set(path, "unreadable");
      return undefined;
    });
    return { path, file, link: stampOf(entry) };
  };
  for (let at = 0; at < paths.length; at += AT_ONCE) {
    const found = await Promise.all(paths.slice(at, at + AT_ONCE).map((path) => stampOne(path).catch((err: unknown) => {
      // A name that is no UTF-8 cannot be asked for; any other that is gone was deleted this moment.
      if (!isGone(err) || path.includes("�")) unchecked.set(path, "unreadable");
      return undefined;
    })));
    for (const file of found) if (file) files.push(file);
  }
  return files;
}

/** The objects a path is known by. */
export interface ReadObjects {
  /** Of a link's own text. */
  text?: string;
  /** Of the file, or of the one a link leads to. Undefined for one past the limits; empty when there is nothing to know it by. */
  objects?: readonly string[];
}

/** The object of a link's own text; undefined when it says nothing or cannot be read. */
export async function objectOfText(absPath: string, format: ObjectFormat): Promise<string | undefined> {
  const text = await readlink(absPath, { encoding: "buffer" }).catch(() => undefined);
  return text && isTelling(text) ? objectId(text, format) : undefined;
}

/** What each of `files` is known by, the smallest read first. */
export async function readFiles(
  root: string, files: readonly StampedFile[], format: ObjectFormat, limits: ReadingLimits, unchecked: Unchecked,
): Promise<Map<string, ReadObjects>> {
  const found = new Map<string, ReadObjects>();
  const within: StampedFile[] = [];
  let bytes = 0;
  const sizeOf = ({ file }: StampedFile): number => file?.size ?? 0;
  for (const file of [...files].sort((a, b) => sizeOf(a) - sizeOf(b))) {
    const size = sizeOf(file);
    found.set(file.path, file.link ? { text: await objectOfText(join(root, file.path), format) } : {});
    if (size > limits.fileBytes || bytes + size > limits.bytes) continue;
    bytes += size;
    within.push(file);
  }
  const read = async ({ path, file }: StampedFile): Promise<void> => {
    let objects: string[] = [];
    try {
      const content = file && await readFile(join(root, path));
      if (content && isTelling(content)) objects = objectsOf(content, format);
    } catch (err) {
      if (!isGone(err)) unchecked.set(path, "unreadable");
    }
    found.get(path)!.objects = objects;
  };
  // Several at a time: a disk takes far longer to find many small files than to read them.
  const waiting = within.values();
  await Promise.all(Array.from({ length: READERS }, async () => { for (const file of waiting) await read(file); }));
  return found;
}

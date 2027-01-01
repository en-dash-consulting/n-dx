/**
 * Recognises a file git ignored under the name a run moved or copied it to.
 * Only a path new in the run is asked about, and bytes the starting commit
 * holds are never private.
 *
 * - Moved: the path holds the recorded file, by device, inode and birth time;
 *   or the recorded file is gone and the path holds the bytes it had at the
 *   start, whatever its name. A tool that writes a file again gives it a new
 *   identity, not new bytes.
 * - Copied: the path has the name of a recorded file that is still there, and
 *   the bytes it holds now, through a link if it is one.
 * - Not a copy but the original, whose output the ignored file is: that file
 *   was written again in the run, no earlier than the path last changed; or
 *   both are one file now, and not the recorded one.
 *
 * `docs/guide/configuration.md` names what this cannot recognise.
 *
 * @module hench/agent/analysis/moved-ignored-files
 */

import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readlinkSync, statSync, type BigIntStats } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, posix } from "node:path";

/** Git prints composed names on macOS whatever the disk holds; `readdir` gives the disk's. */
export const canonicalPath = (path: string): string => path.normalize("NFC");

/**
 * How many bytes of the recorded files are read at the start: none of a file
 * over `perFile`, and no more once `total` is reached, smallest files first.
 *
 * Measured on this repository (4,000 files, 80 MB, the largest 1.8 MB), on an
 * Apple silicon Mac: 3,742 files and 33 MB in 65 to 70 ms with 16 reads at a
 * time, and 200 to 220 ms one after another. 64 MiB would read 240 files more
 * in 85 to 90 ms.
 */
export const IGNORED_READ_BOUNDS = { perFile: 1024 * 1024, total: 32 * 1024 * 1024 };
const READS_AT_ONCE = 16;

/** What a run started with. Every path is repository-relative. */
export interface RecordedStart {
  root: string;
  /** The files git ignored, as they are named on disk. */
  ignored: readonly string[];
  /** Other paths that were there before the run, so never a moved or copied file: those `git status` listed, at least. */
  listed: readonly string[];
  /** `git ls-tree -r -z` of the starting commit; empty when there is none, or when `listed` has its paths instead. */
  tree: string;
}

/** Undefined for a missing entry, and for one that cannot be read. `follow` a link, or read the link itself. */
function entryAt(abs: string, follow = false): BigIntStats | undefined {
  try {
    return (follow ? statSync : lstatSync)(abs, { bigint: true });
  } catch {
    return undefined;
  }
}

/**
 * What stays the same when a file is renamed. The birth time tells it from a
 * later file that was given the same inode; a file system that reports none
 * gives no identity.
 */
export function fileIdentity(entry: Pick<BigIntStats, "dev" | "ino" | "birthtimeNs">): string | undefined {
  return entry.ino > 0n && entry.birthtimeNs > 0n ? `${entry.dev}:${entry.ino}:${entry.birthtimeNs}` : undefined;
}

const isSameFile = (a: BigIntStats, b: BigIntStats): boolean =>
  a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs;

/** The starting commit's paths, and the ids of its contents. */
function parseTree(tree: string): { paths: Set<string>; blobs: Set<string> } {
  const paths = new Set<string>();
  const blobs = new Set<string>();
  for (const line of tree.split("\0")) {
    const tab = line.indexOf("\t");
    if (tab === -1) continue;
    paths.add(canonicalPath(line.slice(tab + 1)));
    blobs.add(line.slice(0, tab).split(" ")[2]!);
  }
  return { paths, blobs };
}

/** Whether `bytes` are among `blobs`, as they are or with the line endings git stores. */
function isCommitted(bytes: Buffer, blobs: ReadonlySet<string>): boolean {
  const [anId] = blobs;
  if (!anId) return false;
  const id = (content: Buffer): string =>
    createHash(anId.length === 64 ? "sha256" : "sha1").update(`blob ${content.length}\0`).update(content).digest("hex");
  return blobs.has(id(bytes)) || blobs.has(id(Buffer.from(bytes.toString("latin1").replace(/\r\n/g, "\n"), "latin1")));
}

/** Tells contents apart; the text of a link is never the bytes of a file. */
const contentsKey = (bytes: Buffer, isLink: boolean): string =>
  `${isLink ? "link" : "file"}:${createHash("sha256").update(bytes).digest("hex")}`;

const addTo = (map: Map<string, string[]>, key: string, path: string): void => {
  const same = map.get(key);
  if (same) same.push(path);
  else map.set(key, [path]);
};

/** The recorded paths by the contents they have now, within `bounds`. A file that cannot be read has none. */
async function readContents(
  root: string,
  files: readonly { path: string; size: number }[],
  bounds: typeof IGNORED_READ_BOUNDS,
): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  let left = bounds.total;
  const queue = files.filter(({ size }) => size > 0 && size <= bounds.perFile)
    .sort((a, b) => a.size - b.size)
    .filter(({ size }) => (left -= size) >= 0)
    .values();
  await Promise.all(Array.from({ length: READS_AT_ONCE }, async () => {
    for (const { path } of queue) {
      const bytes = await readFile(join(root, path)).catch(() => undefined);
      if (bytes) addTo(found, contentsKey(bytes, false), path);
    }
  }));
  return found;
}

/**
 * Record what the ignored files are and hold now, and return what tells,
 * later, which of them a path new since then holds: the recorded name, or
 * undefined. The returned function reads the disk.
 */
export async function recordIgnoredFiles(
  start: RecordedStart,
  { identityOf = fileIdentity, bounds = IGNORED_READ_BOUNDS }: { identityOf?: typeof fileIdentity; bounds?: typeof IGNORED_READ_BOUNDS } = {},
): Promise<(path: string) => string | undefined> {
  const at = (path: string): string => join(start.root, path);
  const fold = (path: string): string => canonicalPath(path).toLowerCase();
  const byIdentity = new Map<string, string>();
  const byName = new Map<string, string[]>();
  const byFoldedPath = new Map<string, string>();
  const links = new Map<string, string[]>();
  /** The recorded regular files, through a link, as they were. */
  const before = new Map<string, BigIntStats>();
  for (const path of start.ignored) {
    addTo(byName, canonicalPath(posix.basename(path)), path);
    byFoldedPath.set(fold(path), path);
    const entry = entryAt(at(path));
    if (!entry) continue;
    const identity = identityOf(entry);
    if (identity) byIdentity.set(identity, path);
    if (entry.isSymbolicLink()) addTo(links, contentsKey(readlinkSync(at(path), { encoding: "buffer" }), true), path);
    const file = entry.isSymbolicLink() ? entryAt(at(path), true) : entry;
    if (file?.isFile()) before.set(path, file);
  }
  const files = await readContents(start.root, [...before].map(([path, { size }]) => ({ path, size: Number(size) })), bounds);
  const sizes = new Set([...files.values()].flat().map((path) => before.get(path)!.size));

  const listed = new Set(start.listed.map(canonicalPath));
  // Read only once a file may be a recorded one, which few runs see.
  let parsed: ReturnType<typeof parseTree> | undefined;
  const tree = () => parsed ??= parseTree(start.tree);
  const wasThere = (path: string): boolean => listed.has(canonicalPath(path)) || tree().paths.has(canonicalPath(path));

  /** By identity, or under its old name in another case, where the file system ignores case. */
  const sameFileAs = (path: string, entry: BigIntStats): string | undefined => {
    const identity = identityOf(entry);
    const moved = identity === undefined ? undefined : byIdentity.get(identity);
    if (moved !== undefined) return moved;
    const recased = byFoldedPath.get(fold(path));
    const now = recased === undefined ? undefined : entryAt(at(recased));
    return now && isSameFile(now, entry) ? recased : undefined;
  };

  /** By the bytes at the start of a recorded file that is no longer where it was. */
  const rewrittenFrom = (path: string, entry: BigIntStats): string | undefined => {
    const isLink = entry.isSymbolicLink();
    if (isLink ? links.size === 0 : !entry.isFile() || !sizes.has(entry.size)) return undefined;
    let bytes: Buffer;
    try {
      bytes = isLink ? readlinkSync(at(path), { encoding: "buffer" }) : readFileSync(at(path));
    } catch {
      // Nothing to compare; its name and size may still say it is a copy.
      return undefined;
    }
    const source = (isLink ? links : files).get(contentsKey(bytes, isLink))?.find((candidate) => entryAt(at(candidate))?.isDirectory() ?? true);
    return source !== undefined && !isCommitted(bytes, tree().blobs) ? source : undefined;
  };

  /** Whether the run wrote `source` from the file `entry` is, as a build does, and not the reverse. */
  const isOutputOf = (source: string, now: BigIntStats, entry: BigIntStats): boolean => {
    const was = before.get(source);
    if (!was) return false;
    const replaced = !isSameFile(was, now);
    if (isSameFile(now, entry)) return replaced;
    return (replaced || was.size !== now.size || was.mtimeNs !== now.mtimeNs) && now.ctimeNs >= entry.ctimeNs;
  };

  const copiedFrom = (path: string, entry: BigIntStats): string | undefined => {
    if (!entry.isFile() || entry.size === 0n) return undefined;
    const sources = (byName.get(canonicalPath(posix.basename(path))) ?? []).filter((source) => {
      const now = entryAt(at(source), true);
      return now?.isFile() && now.size === entry.size && !isOutputOf(source, now, entry);
    });
    if (sources.length === 0) return undefined;
    try {
      const bytes = readFileSync(at(path));
      const source = sources.find((candidate) => readFileSync(at(candidate)).equals(bytes));
      return source !== undefined && !isCommitted(bytes, tree().blobs) ? source : undefined;
    } catch {
      // Same name and size, and no way to tell them apart: taken as the private file.
      return sources[0];
    }
  };

  return (path) => {
    const entry = entryAt(at(path));
    if (!entry || entry.isDirectory()) return undefined;
    const origin = sameFileAs(path, entry) ?? rewrittenFrom(path, entry) ?? copiedFrom(path, entry);
    return origin !== undefined && !wasThere(path) ? origin : undefined;
  };
}

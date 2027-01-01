/**
 * Recognises a file git ignored under the name a run moved or copied it to.
 *
 * - Moved: the file under the new name is the recorded one, by device, inode
 *   and birth time.
 * - Copied: it has the name and the bytes of a recorded file that is still
 *   where it was.
 *
 * `docs/guide/configuration.md` names what this cannot recognise.
 *
 * @module hench/agent/analysis/moved-ignored-files
 */

import { createHash } from "node:crypto";
import { lstatSync, readFileSync, type BigIntStats } from "node:fs";
import { join, posix } from "node:path";

/** Git prints composed names on macOS whatever the disk holds; `readdir` gives the disk's. */
export const canonicalPath = (path: string): string => path.normalize("NFC");

/** What a run started with. Every path is repository-relative. */
export interface RecordedStart {
  root: string;
  /** The files git ignored, as they are named on disk. */
  ignored: readonly string[];
  /** The other paths `git status` listed: there before the run, so never a moved or copied one. */
  listed: readonly string[];
  /** `git ls-tree -r -z` of the starting commit; empty when there is none or it could not be read. */
  tree: string;
}

/** Undefined for a missing entry, and for one that cannot be read. */
function entryAt(abs: string): BigIntStats | undefined {
  try {
    return lstatSync(abs, { bigint: true });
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

/**
 * Record the ignored files' identities now, and return what tells, later,
 * which of them a path new since then holds: the recorded name, or undefined.
 */
export function recordIgnoredFiles(
  start: RecordedStart,
  identityOf: typeof fileIdentity = fileIdentity,
): (path: string) => string | undefined {
  const byIdentity = new Map<string, string>();
  const byName = new Map<string, string[]>();
  for (const path of start.ignored) {
    const entry = entryAt(join(start.root, path));
    const identity = entry && identityOf(entry);
    if (identity) byIdentity.set(identity, path);
    const name = canonicalPath(posix.basename(path));
    const same = byName.get(name);
    if (same) same.push(path);
    else byName.set(name, [path]);
  }
  const listed = new Set(start.listed.map(canonicalPath));
  // Read only once a file may be a recorded one, which few runs see.
  let parsed: ReturnType<typeof parseTree> | undefined;
  const tree = () => parsed ??= parseTree(start.tree);
  const wasThere = (path: string): boolean => listed.has(canonicalPath(path)) || tree().paths.has(canonicalPath(path));

  const copiedFrom = (path: string, entry: BigIntStats): string | undefined => {
    if (!entry.isFile() || entry.size === 0n) return undefined;
    const sources = (byName.get(canonicalPath(posix.basename(path))) ?? []).filter((source) => {
      const original = entryAt(join(start.root, source));
      return original?.isFile() && original.size === entry.size;
    });
    if (sources.length === 0 || wasThere(path)) return undefined;
    try {
      const bytes = readFileSync(join(start.root, path));
      const source = sources.find((candidate) => readFileSync(join(start.root, candidate)).equals(bytes));
      return source !== undefined && !isCommitted(bytes, tree().blobs) ? source : undefined;
    } catch {
      // Same name and size, and no way to tell them apart: taken as the private file.
      return sources[0];
    }
  };

  return (path) => {
    const entry = entryAt(join(start.root, path));
    if (!entry || entry.isDirectory()) return undefined;
    const identity = identityOf(entry);
    const moved = identity === undefined ? undefined : byIdentity.get(identity);
    return moved !== undefined && !wasThere(path) ? moved : copiedFrom(path, entry);
  };
}

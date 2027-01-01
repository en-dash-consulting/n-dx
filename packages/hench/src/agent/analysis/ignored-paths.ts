/**
 * What git ignores at one moment, file by file.
 *
 * Git lists a wholly ignored folder as one entry. Taken as it is, a file added
 * there later would read as ignored from the start, so each such folder is
 * walked and its files recorded. A recorded file is known by its path and,
 * once moved or copied, by `moved-ignored-files.ts`.
 *
 * @module hench/agent/analysis/ignored-paths
 */

import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { canonicalPath as canonical, recordIgnoredFiles } from "./moved-ignored-files.js";
import { GIT_MAX_BUFFER, readGit } from "./review-repairs.js";

/**
 * How many directory entries the walk records for one ignored folder and for
 * all of them. A folder past either bound is covered as a whole: every path in
 * it counts as ignored, later ones too.
 *
 * Measured on this repository (48 ignored folders, 59,000 entries, 51,000 of
 * them in the root `node_modules`), on an Apple silicon Mac: 18 ms, 47 ms on
 * the first run, beside 215 ms for the `git status` that lists the folders.
 * Without a bound: 230 to 500 ms. Three folders pass the first bound: two
 * `node_modules` and the web build. Recording the identities of the 4,100
 * files adds 6 to 10 ms, and reading their contents, bounded by
 * `IGNORED_READ_BOUNDS`, about 65 ms: the whole read went from 123 to 144 ms
 * to 172 to 211 ms.
 */
export const IGNORED_WALK_BOUNDS = { perFolder: 1_000, total: 20_000 };

/** A record of the paths git ignored. Every path is repository-relative, with `/`. */
export interface IgnoredPaths {
  /**
   * Whether git ignored this path then, or the file it holds now under another
   * name ({@link movedFrom}). A file where a folder was, or the reverse, is a
   * new path. `dir/`, as git lists a nested repository, counts when anything
   * recorded is in it.
   */
  wasIgnored: (path: string) => boolean;
  /** The name git ignored a file by, when `path` is new since and holds that file, moved or copied. Reads the disk. */
  movedFrom: (path: string) => string | undefined;
  /**
   * Names for those of `visible` that git ignored, sorted: an ignored folder
   * once when all that was in it is in `visible` and nothing new beside it,
   * otherwise the files. Spelled as in `visible`.
   */
  name: (visible: readonly string[]) => string[];
}

/** What was in the wholly ignored folders. Folder names end in `/`. */
export interface IgnoredFolders {
  files: Set<string>;
  /** Folders covered as a whole: past a bound, unreadable, or a nested repository. */
  whole: Set<string>;
  /** Those of `whole` that are nested repositories, which git lists as `dir` once added. */
  repositories: Set<string>;
}

/** The folders `path` is in, outermost first, each ending in `/`. */
function* foldersOf(path: string): Generator<string> {
  for (let slash = path.indexOf("/"); slash !== -1; slash = path.indexOf("/", slash + 1)) yield path.slice(0, slash + 1);
}

/** `folder`, one of the folders `path` is in, as `path` spells it. */
const spelledIn = (path: string, folder: string): string =>
  `${path.split("/").slice(0, folder.split("/").length - 1).join("/")}/`;

/**
 * Record what is in `folders`, never following a link: a link is a file here,
 * as it is to git. All folders are walked level by level together, so a large
 * one cannot use up the total before a small one is read.
 */
export async function walkIgnoredFolders(
  root: string,
  folders: readonly string[],
  bounds: { perFolder: number; total: number } = IGNORED_WALK_BOUNDS,
): Promise<IgnoredFolders> {
  const whole = new Set<string>();
  const repositories = new Set<string>();
  const walked = new Map(folders.map((folder) => [folder, { entries: 0, files: [] as string[] }]));
  let total = 0;
  const queue = folders.map((folder) => ({ top: folder, dir: folder }));
  for (const { top, dir } of queue) {
    if (whole.has(top)) continue;
    if (total >= bounds.total) {
      whole.add(top);
      continue;
    }
    const entries = await readdir(join(root, dir), { withFileTypes: true }).catch((): Dirent[] | undefined => undefined);
    // A folder that cannot be read may hold anything.
    if (!entries) {
      whole.add(dir);
      continue;
    }
    if (entries.some((entry) => entry.name === ".git")) {
      whole.add(dir);
      repositories.add(dir);
      continue;
    }
    const seen = walked.get(top)!;
    seen.entries += entries.length;
    total += Math.min(entries.length, bounds.perFolder);
    if (seen.entries > bounds.perFolder) {
      whole.add(top);
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) queue.push({ top, dir: `${dir}${entry.name}/` });
      else seen.files.push(`${dir}${entry.name}`);
    }
  }
  const files = [...walked].flatMap(([folder, seen]) => whole.has(folder) ? [] : seen.files);
  return { files: new Set(files), whole, repositories };
}

/**
 * Which paths git ignores now.
 *
 * `git status`, not `git ls-files -o -i --directory`: that also lists a folder
 * that is empty or holds only ignored files, and a new file there is not ignored.
 */
export async function readIgnored(projectDir: string): Promise<IgnoredPaths> {
  const [raw, top, listing] = await Promise.all([
    readGit(projectDir, ["status", "--porcelain=v1", "-z", "--ignored=matching", "--untracked-files=all", "--no-renames"]),
    readGit(projectDir, ["rev-parse", "--show-toplevel"]),
    readGit(projectDir, ["ls-tree", "-r", "-z", "--full-tree", "HEAD"]).catch(() => undefined),
  ]);
  const root = top.trim();
  // No commit yet, or a listing that failed or is too long. The index has every path of the commit
  // except those staged as deleted, which the status lists. No bytes then count as committed.
  const indexed = listing === undefined
    ? (await readGit(root, ["ls-files", "-z"], { maxBuffer: 4 * GIT_MAX_BUFFER })).split("\0")
    : [];
  const entries = raw.split("\0").filter(Boolean);
  const listed = entries.filter((entry) => !entry.startsWith("!! ")).map((entry) => entry.slice(3));
  const ignored = entries.filter((entry) => entry.startsWith("!! ")).map((entry) => entry.slice(3));
  const folders = ignored.filter((entry) => entry.endsWith("/"));
  const inside = await walkIgnoredFolders(root, folders);
  const recorded = [...ignored.filter((entry) => !entry.endsWith("/")), ...inside.files];
  const originOf = await recordIgnoredFiles({ root, ignored: recorded, listed: [...listed, ...indexed], tree: listing ?? "" });
  return ignoredPaths(recorded, folders, inside, originOf);
}

function ignoredPaths(
  recordedFiles: readonly string[],
  folders: readonly string[],
  inside: IgnoredFolders,
  originOf: (path: string) => string | undefined,
): IgnoredPaths {
  const files = new Set(recordedFiles.map(canonical));
  const whole = new Set([...inside.whole].map(canonical));
  const repositories = new Set([...inside.repositories].map(canonical));
  const tops = new Set(folders.map(canonical));

  const isRecorded = (given: string): boolean => {
    const path = canonical(given);
    if (files.has(path) || repositories.has(`${path}/`)) return true;
    for (const folder of foldersOf(path)) if (whole.has(folder)) return true;
    return path.endsWith("/") && [...files, ...whole].some((recorded) => recorded.startsWith(path));
  };
  const movedFrom = (path: string): string | undefined => isRecorded(path) ? undefined : originOf(path);
  const wasIgnored = (path: string): boolean => isRecorded(path) || originOf(path) !== undefined;

  const name = (visible: readonly string[]): string[] => {
    const shown = new Set(visible.map(canonical));
    const isShown = (recorded: string): boolean => {
      if (shown.has(recorded)) return true;
      for (const folder of foldersOf(recorded)) if (shown.has(folder)) return true;
      if (!recorded.endsWith("/")) return false;
      return (repositories.has(recorded) && shown.has(recorded.slice(0, -1))) || [...shown].some((path) => path.startsWith(recorded));
    };
    // The ignored folders that show completely, with nothing new in them.
    const complete = new Set(tops);
    const dropFoldersOf = (path: string): void => {
      for (const folder of foldersOf(path)) complete.delete(folder);
    };
    for (const path of shown) if (!isRecorded(path)) dropFoldersOf(path);
    for (const recorded of [...files, ...whole]) if (!isShown(recorded)) dropFoldersOf(recorded);
    return [...new Set(visible.filter(wasIgnored).map((given) => {
      const path = canonical(given);
      for (const folder of foldersOf(path)) if (complete.has(folder) || whole.has(folder)) return spelledIn(given, folder);
      return repositories.has(`${path}/`) ? `${given}/` : given;
    }))].sort();
  };

  return { wasIgnored, movedFrom, name };
}

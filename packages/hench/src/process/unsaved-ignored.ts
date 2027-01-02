/**
 * What git ignored when a `--keep-unsaved` run started, in folders it ignores
 * as a whole too. Such a file can hold a password: it is never committed, and
 * it is never copied. A single one the build changed is only named, since
 * builds write ignored files all the time, and so is an ignored folder that is
 * gone. Changes inside a folder are not named.
 *
 * @module hench/process/unsaved-ignored
 */

import { existsSync } from "node:fs";
import { lstat, readlink, stat } from "node:fs/promises";
import { join } from "node:path";
import { isHenchRuntimeArtifact } from "../store/artifacts.js";
import { exec, getCurrentHead } from "./exec.js";
import { execCheckedGit, NO_HOOKS } from "./git-mutation.js";
import {
  areSameStamps, listFolders, objectOfText, objectsOf, objectsOfFile, objectsOfLarge, readContent, readFiles, READING_LIMITS, stampFiles,
  type ReadingLimits, type ReadObjects, type Stamps, type Unchecked,
} from "./ignored-contents.js";
import { readKnownPrefix, readKnownTree } from "./known-tree.js";
import { ABSENT } from "./tree-files.js";
import {
  isInnerRepository, readCommitEntries, readIndexEntries, readList, UnsavedFilesUncheckedError, type RecordedEntry,
} from "./unsaved-files.js";
import { isTelling, objectId, objectsOfConverted, objectsWhenCommitted, readObjectFormat, type ObjectFormat } from "./unsaved-history.js";

const GIT_TIMEOUT = 60_000;
const LIST_BUFFER = 64 * 1024 * 1024;

/** What ignored files hold at one moment, to know it by under another name. */
export class IgnoredContents {
  /** The ignored file a git object holds the content of. What is not private is left out. */
  readonly held = new Map<string, string>();
  /** Every file each object of {@link held} was found in: several can hold the same. */
  readonly holders = new Map<string, string[]>();
  /**
   * Objects of {@link held} that only files in ignored folders hold, each with all objects of its file: an older
   * commit can have one of them already.
   */
  readonly inFolders = new Map<string, readonly string[]>();
  /**
   * For each object of {@link held}, those its file was added with: the same content with other line ends. What a
   * filter makes of a file is added by itself, because it can lack a part.
   */
  readonly sameButLineEnds = new Map<string, readonly string[]>();
  /** Files too large to be read, as they were. They are read when something has a size they can be committed with. */
  readonly past = new Map<string, { stamps: Stamps; isInFolder: boolean }>();

  /** @param isOpen Whether an object is no secret, as one the project has committed. */
  constructor(private readonly isOpen: (object: string) => boolean) {}

  /** Add what one file holds. Gives back whether that is private. */
  add(path: string, objects: readonly string[], isInFolder: boolean): boolean {
    if (objects.length === 0 || objects.some(this.isOpen)) return false;
    for (const object of objects) {
      const holders = this.holders.get(object);
      if (holders) holders.push(path);
      else this.holders.set(object, [path]);
      // The rule for a single file is the stricter one, so those come first.
      if (this.held.has(object)) continue;
      this.held.set(object, path);
      this.sameButLineEnds.set(object, objects);
      if (isInFolder) this.inFolders.set(object, objects);
    }
    return true;
  }
}

/** What they held at the start; never brought up to date. */
export class IgnoredAtStart extends IgnoredContents {
  /** Ignored files outside ignored folders, each with a print of what it held. */
  readonly files = new Map<string, string>();
  /** Ignored folders, with a trailing slash. */
  readonly folders: string[] = [];
  /** Those of {@link folders} already told as gone. */
  readonly gone = new Set<string>();
  /** Each ignored file as it was last read. */
  readonly seen = new Map<string, ReadObjects & { stamps: Stamps }>();
  /** What could not be read or compared. The build goes on. */
  readonly unchecked: Unchecked = new Map();
  /** Those of {@link unchecked} that were said. */
  readonly saidUnchecked = new Set<string>();

  /**
   * @param format How git names objects here.
   * @param isOwn n-dx's own files, which are never read.
   * @param committed What the last commit before the build held: `.env` may be the same as `.env.example`.
   */
  constructor(
    readonly format: ObjectFormat, readonly isOwn: (path: string) => boolean, readonly committed: ReadonlySet<string>,
  ) {
    super((object) => committed.has(object));
  }
}

/** What to know a file by: the object id of a small one, for any other words that are no object's id. */
async function print(absPath: string, format: ObjectFormat): Promise<string> {
  const content = await readContent(absPath);
  return typeof content === "string" ? content : objectId(content, format);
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
  return await objectsOfFile(absPath, format) ?? [];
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

/** The paths git ignores now, n-dx's own left out; a folder is one path, with a trailing slash. */
async function listIgnored(
  projectDir: string, root: string, isOwn: (path: string) => boolean,
): Promise<{ files: string[]; folders: string[]; inRoot: ReadonlySet<string>; isIgnored: (path: string) => boolean }> {
  // `matching`: a folder a pattern names is one line, a file a pattern names is its own.
  const { stdout } = await execCheckedGit(
    projectDir, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=matching", "--no-renames"],
    GIT_TIMEOUT, { ...process.env, GIT_OPTIONAL_LOCKS: "0" }, { hooksPath: NO_HOOKS, maxBuffer: LIST_BUFFER },
  );
  const inRoot = stdout.split("\0").filter((line) => line.startsWith("!! ")).map((line) => line.slice(3));
  const paths = [...inRoot, ...await listIgnoredInSubmodules(root)].filter((path) => !isOwn(path));
  const isFolder = (path: string): boolean => path.endsWith("/");
  const files = paths.filter((path) => !isFolder(path));
  const folders = paths.filter(isFolder);
  const single = new Set(files);
  const isIgnored = (path: string): boolean => single.has(path) || (!isOwn(path) && folders.some((folder) => path.startsWith(folder)));
  return { files, folders, inRoot: new Set(inRoot), isIgnored };
}

/** What git ignores now, by name alone: a save point never needs what such files hold. */
export async function readIgnoredPaths(
  projectDir: string, isLeftOut: (path: string) => boolean,
): Promise<{ files: string[]; folders: string[] }> {
  const { root, inRepository } = await readKnownTree(projectDir);
  if (!inRepository) return { files: [], folders: [] };
  const prefix = await readKnownPrefix(projectDir);
  const { files, folders } = await listIgnored(projectDir, root, (path) => isHenchRuntimeArtifact(path, prefix) || isLeftOut(path));
  return { files, folders };
}

/** Read what git ignores now, n-dx's own files (`isPlanFile` among them) left out. */
export async function readIgnored(
  projectDir: string, isPlanFile: (path: string) => boolean, limits: ReadingLimits = READING_LIMITS,
): Promise<IgnoredAtStart> {
  const { root, inRepository } = await readKnownTree(projectDir);
  if (!inRepository) return new IgnoredAtStart("sha1", isPlanFile, new Set());
  const prefix = await readKnownPrefix(projectDir);
  const isOwn = (path: string): boolean => isHenchRuntimeArtifact(path, prefix) || isPlanFile(path);
  const committed = [...(await readCommitEntries(root, getCurrentHead(root))).values()].map((entry) => entry.split(" ")[1]!);
  const format = await readObjectFormat(root);
  const ignored = new IgnoredAtStart(format, isOwn, new Set(committed));
  const listed = await listIgnored(projectDir, root, isOwn);
  ignored.folders.push(...listed.folders);

  const known: string[] = [];
  const large: string[] = [];
  const stamped = new Map((await stampFiles(root, listed.files, listed.isIgnored, ignored.unchecked)).map((file) => [file.path, file]));
  for (const path of listed.files) {
    const absPath = join(root, path);
    const own = await readContent(absPath);
    ignored.files.set(path, typeof own === "string" ? own : objectId(own, format));
    const found = stamped.get(path);
    if (!found) continue;
    const { file, link } = found;
    const text = link && await objectOfText(absPath, format);
    if (text) ignored.add(path, [text], false);
    // One outside the ignored folders is read whatever its size, and a link by what it leads to.
    const content = !file ? Buffer.alloc(0) : link ? await readContent(absPath, stat) : own;
    const isLarge = typeof content === "string";
    const objects = isLarge ? await objectsOfLarge(absPath, format) : isTelling(content) ? objectsOf(content, format) : [];
    if (!objects) ignored.unchecked.set(path, "unreadable");
    ignored.seen.set(path, { stamps: { file, link }, text, objects: objects ?? [] });
    if (ignored.add(path, objects ?? [], false) && listed.inRoot.has(path)) (isLarge ? large : known).push(path);
  }
  // Under a name of the same kind a filter can change what a commit holds of it.
  const filtered = [
    ...await objectsWhenCommitted(root, known, format),
    // Git can run out of time on very large ones, and that is no reason not to start.
    ...await objectsOfConverted(root, large, format).catch(() => new Map<string, string>()),
  ];
  for (const [object, path] of filtered) ignored.add(path, [object], false);

  const inFolders = await listFolders(root, listed.folders, isOwn, limits.files, ignored.unchecked);
  await readChanged(root, inFolders, listed.isIgnored, ignored, limits);
  addSeen(ignored, ignored, inFolders, true);
  return ignored;
}

/** Read those of `paths` that are not as they were when they were last read, and remember them. */
async function readChanged(
  root: string, paths: readonly string[], isIgnored: (path: string) => boolean, ignored: IgnoredAtStart, limits: ReadingLimits,
): Promise<void> {
  const changed = (await stampFiles(root, paths, isIgnored, ignored.unchecked)).filter((found) => {
    const before = ignored.seen.get(found.path);
    return !before || !areSameStamps(before.stamps, found);
  });
  const read = await readFiles(root, changed, ignored.format, limits, ignored.unchecked);
  for (const { path, file, link } of changed) ignored.seen.set(path, { stamps: { file, link }, ...read.get(path) });
}

/** Put what is remembered of `paths` into `contents`. */
function addSeen(contents: IgnoredContents, { seen }: IgnoredAtStart, paths: readonly string[], isInFolder: boolean): void {
  for (const path of paths) {
    const file = seen.get(path);
    // By itself: the project can have a link's text and not what it leads to, or the other way round.
    if (file?.text) contents.add(path, [file.text], isInFolder);
    if (file?.objects) contents.add(path, file.objects, isInFolder);
    else if (file) contents.past.set(path, { stamps: file.stamps, isInFolder });
  }
}

/**
 * What ignored files hold right now, for the look at one commit. Only files
 * that changed since the last time are read. The build writes into ignored
 * folders as well, so what the commit would hold anyway (`handed`) is left out.
 */
export async function readIgnoredNow(
  projectDir: string, ignored: IgnoredAtStart, handed: ReadonlySet<string>, limits: ReadingLimits = READING_LIMITS,
): Promise<IgnoredContents> {
  const now = new IgnoredContents((object) => handed.has(object) || ignored.committed.has(object));
  const { root, inRepository } = await readKnownTree(projectDir);
  if (!inRepository) return now;
  const { files, folders, isIgnored } = await listIgnored(projectDir, root, ignored.isOwn);
  const inFolders = await listFolders(root, folders, ignored.isOwn, limits.files, ignored.unchecked);
  await readChanged(root, [...files, ...inFolders], isIgnored, ignored, limits);
  addSeen(now, ignored, files, false);
  addSeen(now, ignored, inFolders, true);
  return now;
}

/**
 * Read the files past the limits that can be as large as something a commit would
 * hold: `objects` of git's, or files of these `sizes`. Plain line ends make a
 * file smaller, by half at most. One that is no longer as it was cannot be compared.
 */
export async function readPast(
  projectDir: string, ignored: IgnoredAtStart, contents: IgnoredContents, objects: readonly string[], sizes: readonly number[] = [],
): Promise<void> {
  if (contents.past.size === 0) return;
  const { root } = await readKnownTree(projectDir);
  const wanted = new Set(sizes);
  // A file that could not be read has words in place of an id.
  const ids = objects.filter((object) => /^[0-9a-f]{40,}$/.test(object));
  if (ids.length > 0) {
    const [listed = ""] = await readList(
      root, ["cat-file", "--batch-check=%(objectsize)"], undefined, ids.map((id) => `${id}\n`).join(""),
    );
    // For one git does not have, the line is no number.
    for (const line of listed.split("\n").filter(Boolean)) wanted.add(Number(line));
  }
  const allWanted = [...wanted];
  for (const [path, { stamps, isInFolder }] of [...contents.past]) {
    const whole = stamps.file!.size;
    if (!allWanted.some((size) => size <= whole && size >= whole / 2)) continue;
    contents.past.delete(path);
    const isAsBefore = async (): Promise<boolean> => {
      // What a link leads to counted when it was read.
      const [found] = await stampFiles(root, [path], () => true, new Map());
      return found !== undefined && areSameStamps(found, stamps);
    };
    const read = await isAsBefore() ? await objectsOfLarge(join(root, path), ignored.format) : [];
    if (!read) ignored.unchecked.set(path, "unreadable");
    else if (read.length === 0 || !await isAsBefore()) ignored.unchecked.set(path, "changed");
    else contents.add(path, read, isInFolder);
  }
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

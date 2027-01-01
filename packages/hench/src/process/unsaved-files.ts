/**
 * The files that were unsaved before a run (`--keep-unsaved`).
 *
 * A run with the option starts over a person's uncommitted files and must
 * leave them alone. Before the agent starts, each is recorded by what it holds:
 * a hash of the file or link target, its mode, and its index entry. That is
 * how the rest of the run tells a file nobody touched from one the run changed,
 * which `git status` alone cannot: both read ` M`. Only paths and hashes are
 * kept here, never content; the copy of the files is unsaved-copy.ts.
 *
 * What counts as uncommitted work given the record is decided in one place,
 * `findUncommittedWork` (agent/lifecycle/uncommitted-work-gate.ts). This module
 * holds the reading and the comparing; the commits are unsaved-commits.ts.
 *
 * @module hench/process/unsaved-files
 */

import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { lstat, readdir, readlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { UnsavedFile } from "../schema/index.js";
import { isHenchRuntimeArtifact, matchesProjectPath, repoRelativePrefix } from "../store/artifacts.js";
import { exec, getCurrentHead } from "./exec.js";
import { execCheckedGit, execGitMutation, NO_HOOKS } from "./git-mutation.js";
import { copyIndex, withScratchIndex } from "./scratch-index.js";
import { ABSENT, readTreeFacts, repairPathspecs } from "./tree-files.js";

const GIT_TIMEOUT = 30_000;

/** Room for the path lists of a folder with very many files. */
export const LIST_BUFFER = 64 * 1024 * 1024;

/** Marks the index entry of `git add -N`: git reports no object for it. */
export const INTENT_TO_ADD = "intent-to-add";

/** What git calls an empty file, by SHA-1 and by SHA-256. The entry of `git add -N` has it too. */
export const EMPTY_BLOBS: ReadonlySet<string> = new Set([
  "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391", "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813",
]);

/** Git could not list the folder, so nobody can say whether the person's files are as they were. */
export class UnsavedFilesUncheckedError extends Error {
  constructor(cause: unknown, message?: string) {
    super(
      message ?? "The files that were unsaved before the build could not be checked, because git could not read this folder.",
      { cause },
    );
    this.name = "UnsavedFilesUncheckedError";
  }
}

/** Files or folders are there and cannot be read. */
export class UnsavedFilesUnreadableError extends UnsavedFilesUncheckedError {
  constructor(readonly paths: readonly string[], cause?: unknown) {
    super(cause, `The files that were unsaved before the build could not be checked, because n-dx could not read ${paths.join(", ")}.`);
    this.name = "UnsavedFilesUnreadableError";
  }
}

/** Run a git command that prints NUL-separated records, and split them. */
export async function readList(
  cwd: string, args: string[], env?: NodeJS.ProcessEnv, input?: string, timeout = GIT_TIMEOUT,
): Promise<string[]> {
  let result;
  try {
    // Git's own words are read below, so not translated. Reading writes nothing, git's index included.
    result = await execCheckedGit(
      cwd, args, timeout, { ...(env ?? process.env), LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0" },
      { hooksPath: NO_HOOKS, maxBuffer: LIST_BUFFER, ...(input === undefined ? {} : { input }) },
    );
  } catch (err) {
    throw new UnsavedFilesUncheckedError(err);
  }
  // Git skips a folder it cannot open and still ends well.
  const closed = [...result.stderr.matchAll(/could not open directory '(.+?)'/g)].map((match) => match[1]!);
  if (closed.length > 0) throw new UnsavedFilesUnreadableError(closed, new Error(result.stderr.trim()));
  return result.stdout.split("\0").filter(Boolean);
}

/** One path `git status` reports, renames shown as a deletion and a new file. */
export interface DirtyEntry {
  /** Repository-relative; a folder that is a repository of its own is one path, without a slash. */
  path: string;
  /** The index differs from HEAD. */
  staged: boolean;
  /** The file differs from the index, or git does not track it. */
  unstaged: boolean;
  /** Mode and object id the index holds; `""` when untracked. */
  index: string;
}

/** Split `count` space-separated fields off the front of `text`; the last element is the rest. */
function splitFields(text: string, count: number): string[] {
  const fields: string[] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    const next = text.indexOf(" ", at);
    fields.push(text.slice(at, next));
    at = next + 1;
  }
  return [...fields, text.slice(at)];
}

/**
 * Every dirty path, once, with its index entry, hench's runtime artifacts left out.
 * Throws when git cannot answer: "nothing is dirty" would be a guess.
 */
export async function listDirtyEntries(projectDir: string, env?: NodeJS.ProcessEnv, timeout?: number): Promise<DirtyEntry[]> {
  const lines = await readList(
    projectDir, ["status", "--porcelain=v2", "-z", "--untracked-files=all", "--no-renames"], env, undefined, timeout,
  );
  const prefix = await repoRelativePrefix(projectDir);
  const entries: DirtyEntry[] = [];
  const tracked = new Map<string, DirtyEntry>();
  const maybeAnnounced: DirtyEntry[] = [];
  for (const line of lines) {
    if (line.startsWith("? ")) {
      const path = line.slice(2).replace(/\/$/, "");
      // A file removed from the index but still on disk is listed twice, first as a staged deletion.
      const deletion = tracked.get(path);
      if (deletion) deletion.unstaged = true;
      else entries.push({ path, staged: false, unstaged: true, index: "" });
    } else if (line.startsWith("1 ")) {
      // 1 XY sub mH mI mW hH hI path
      const [, xy, sub, , mode, , , object, path] = splitFields(line, 8);
      const entry: DirtyEntry = {
        path: path!,
        staged: xy![0] !== ".",
        unstaged: xy![1] !== ".",
        // `D` and then something: the index has no content for a file HEAD has, and still names it.
        // A submodule's own state is all git says about its content.
        index: xy === ".A" || /^D[^.]/.test(xy!) ? INTENT_TO_ADD : `${mode} ${object}${sub!.startsWith("S") ? ` ${sub}` : ""}`,
      };
      if (xy === ".D" && EMPTY_BLOBS.has(object!)) maybeAnnounced.push(entry);
      entries.push(entry);
      tracked.set(entry.path, entry);
    } else if (line.startsWith("u ")) {
      // u XY sub m1 m2 m3 mW h1 h2 h3 path
      const fields = splitFields(line, 10);
      entries.push({
        path: fields[10]!,
        staged: true,
        unstaged: true,
        index: [...fields.slice(3, 6), ...fields.slice(7, 10)].join(" "),
      });
    }
  }
  // One of `git add -N` that was deleted looks like an empty file that was, but no commit has it.
  if (maybeAnnounced.length > 0) {
    const committed = await readCommitEntries(projectDir, getCurrentHead(projectDir) ?? undefined);
    for (const entry of maybeAnnounced) if (!committed.has(entry.path)) entry.index = INTENT_TO_ADD;
  }
  return entries.filter((entry) => !isHenchRuntimeArtifact(entry.path, prefix));
}

/** An index entry as `git ls-files` prints it. */
export interface IndexEntry {
  /** Mode and object id. */
  index: string;
  /** `git ls-files -v`'s letter for a file git was told not to look at; undefined for any other. */
  flag?: string;
}

/** Mode and object of every file a commit holds, by its repository path; empty when there is no such commit. */
export async function readCommitEntries(root: string, commit: string | undefined): Promise<Map<string, string>> {
  const lines = commit === undefined ? [] : await readList(root, ["ls-tree", "-r", "-z", "--full-tree", commit]);
  return new Map(lines.map((line) => {
    const [, mode, object, path] = /^(\d{6}) \w+ ([0-9a-f]+)\t([^]*)$/.exec(line)!;
    return [path!, `${mode} ${object}`];
  }));
}

/** Every index entry of the repository, unmerged ones left out. `env` can name another index. */
export async function readIndexEntries(root: string, env?: NodeJS.ProcessEnv): Promise<Map<string, IndexEntry>> {
  const entries = new Map<string, IndexEntry>();
  for (const line of await readList(root, ["ls-files", "-v", "-s", "-z"], env)) {
    const match = /^(.) (\d{6} [0-9a-f]+) 0\t([^]*)$/.exec(line);
    // Lower case is assume-unchanged, S skip-worktree, s both.
    if (match) entries.set(match[3]!, { index: match[2]!, ...(/[a-zS]/.test(match[1]!) ? { flag: match[1]! } : {}) });
  }
  return entries;
}

/** Let git look at `paths` again, in the index `env` names. */
export async function clearMarks(root: string, paths: readonly string[], env: NodeJS.ProcessEnv, noHooks: string): Promise<void> {
  for (const mark of ["--no-assume-unchanged", "--no-skip-worktree"]) {
    await execGitMutation(root, ["update-index", "-z", mark, "--stdin"], GIT_TIMEOUT, env, {
      hooksPath: noHooks, input: paths.map((path) => `${path}\0`).join(""),
    });
  }
}

/**
 * Tracked files git was told not to look at that are there and differ from the
 * index. `git status` never lists them, so a copy of the index without the
 * marks is asked instead.
 */
async function listHiddenEntries(projectDir: string, root: string, marked: ReadonlyMap<string, IndexEntry>): Promise<DirtyEntry[]> {
  // One that is not there is left out: that is what a sparse checkout looks like.
  const there: string[] = [];
  for (const path of marked.keys()) if (await lstat(join(root, path)).then(() => true, () => false)) there.push(path);
  if (there.length === 0) return [];
  const paths = new Set(there);
  return withScratchIndex(projectDir, async ({ index, realIndex, env, noHooks }) => {
    await copyIndex(realIndex, index);
    await clearMarks(root, there, env, noHooks);
    return (await listDirtyEntries(projectDir, env)).filter((entry) => paths.has(entry.path) && entry.unstaged);
  });
}

/** What is unsaved when somebody asked already, hidden files included, and the environment that names the index it was asked by. */
interface AskedEntries {
  listed: readonly DirtyEntry[];
  env?: NodeJS.ProcessEnv;
}

/**
 * Every `wanted` entry `git status` lists and the hidden ones, and the marks of
 * those git was told not to look at. Git is not asked again for what is `asked`.
 */
export async function listAllEntries(
  projectDir: string, root: string, wanted: (path: string) => boolean = () => true, asked?: AskedEntries,
): Promise<{ entries: DirtyEntry[]; marked: ReadonlyMap<string, IndexEntry> }> {
  const entries = (asked?.listed ?? await listDirtyEntries(projectDir)).filter((entry) => wanted(entry.path));
  const marked = new Map([...await readIndexEntries(root, asked?.env)].filter(([path, entry]) => entry.flag && wanted(path)));
  const listed = new Map(entries.map((entry) => [entry.path, entry]));
  for (const hidden of asked ? [] : await listHiddenEntries(projectDir, root, marked)) {
    // One that is staged is listed, without a word of its edits in the folder.
    const entry = listed.get(hidden.path);
    if (entry) entry.unstaged = true;
    else entries.push(hidden);
  }
  return { entries, marked };
}

const isMissing = (err: unknown): boolean => ["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "");

/**
 * What a file holds, in the form of `hashEntry` (tree-files.ts), read as a
 * stream so a very large file has a hash too. Throws on one that is there and
 * cannot be read: it is not a missing one.
 */
export async function hashFile(absPath: string, trackMode: boolean): Promise<string> {
  try {
    const entry = await lstat(absPath);
    const hash = createHash("sha256");
    if (entry.isSymbolicLink()) {
      // The target's bytes, as git stores them.
      return `link:${hash.update(await readlink(absPath, { encoding: "buffer" })).digest("hex")}`;
    }
    // Reading a named pipe would wait for ever.
    if (!entry.isFile()) throw new Error("it is not an ordinary file");
    for await (const chunk of createReadStream(absPath)) hash.update(chunk as Buffer);
    return `${hash.digest("hex")}${trackMode && (entry.mode & 0o100) !== 0 ? "+x" : ""}`;
  } catch (err) {
    if (isMissing(err)) return ABSENT;
    throw new UnsavedFilesUnreadableError([absPath], err);
  }
}

/**
 * What git lists in a repository inside this one, one line each: every file it
 * does not ignore there. Undefined when the folder is not a repository.
 *
 * Not `git status` there: that runs programs the inner repository's own config
 * names, and the agent can write that config. `ls-files` with the file system
 * monitor off runs none.
 */
export async function listInnerFiles(absPath: string): Promise<Array<{ line: string; path: string }> | undefined> {
  const inner = await readTreeFacts(absPath, GIT_TIMEOUT);
  // A prefix means git answered for the repository around it: a plain folder.
  if (!inner.inRepository || (await repoRelativePrefix(absPath)) !== "") return undefined;
  const listed = await exec(
    "git",
    ["-c", "core.fsmonitor=false", "ls-files", "-z", "--stage", "--others", "--exclude-standard"],
    { cwd: absPath, timeout: GIT_TIMEOUT, maxBuffer: LIST_BUFFER, env: { ...process.env, LC_ALL: "C" } },
  );
  if (!listed.launched || listed.exitCode !== 0) {
    throw new UnsavedFilesUncheckedError(listed.error ?? new Error(`git could not list the files in ${absPath}`));
  }
  if (/could not open directory/.test(listed.stderr)) throw new UnsavedFilesUnreadableError([absPath], new Error(listed.stderr.trim()));
  return listed.stdout.split("\0").filter(Boolean)
    .map((line) => ({ line, path: line.replace(/^\d{6} [0-9a-f]+ \d\t/, "").replace(/\/$/, "") }));
}

/**
 * {@link hashFile}, and for a repository inside this one (a submodule, or an
 * untracked folder git lists as a single path) its HEAD, its index and every
 * file git does not ignore in it. A plain folder where a file was is a missing file.
 */
export async function hashUnsaved(absPath: string, trackMode: boolean): Promise<string> {
  const isDirectory = await lstat(absPath).then((entry) => entry.isDirectory(), () => false);
  if (!isDirectory) return hashFile(absPath, trackMode);
  const inner = await listInnerFiles(absPath);
  if (!inner) return ABSENT;
  const hash = createHash("sha256").update(`${getCurrentHead(absPath) ?? ""}\0`);
  for (const { line, path } of inner) hash.update(`${line}\0${await hashUnsaved(join(absPath, path), trackMode)}\0`);
  return `repo:${hash.digest("hex")}`;
}

/** A name as a disk that ignores case compares it. */
export const fold = (path: string): string => path.normalize("NFC").toLowerCase();

/**
 * Whether what answers to `path` has another name. After a rename of case only,
 * the old name still finds the file on a disk that ignores case.
 */
export async function goesByOtherCase(root: string, path: string): Promise<boolean> {
  let at = root;
  for (const part of path.split("/")) {
    const names = await readdir(at).catch(() => []);
    if (!names.some((name) => name.normalize("NFC") === part.normalize("NFC"))) return names.some((name) => fold(name) === fold(part));
    at = join(at, part);
  }
  return false;
}

/** Whether a folder above `path` is a link: what answers to it is a file somewhere else, as git sees it too. */
export async function isBehindLink(root: string, path: string): Promise<boolean> {
  for (let at = dirname(path); at !== "."; at = dirname(at)) {
    if ((await lstat(join(root, at)).catch(() => undefined))?.isSymbolicLink()) return true;
  }
  return false;
}

/**
 * {@link hashUnsaved} of a file with a record: one recorded as missing still is when only something else answers to
 * its name. One that was ignored is not looked at.
 */
export async function hashRecorded(
  root: string, { path, file, ignored }: Pick<UnsavedFile, "path" | "file" | "ignored">, trackMode: boolean,
): Promise<string> {
  if (ignored) return ABSENT;
  const now = await hashUnsaved(join(root, path), trackMode);
  return file === ABSENT && now !== ABSENT && (await isBehindLink(root, path) || await goesByOtherCase(root, path)) ? ABSENT : now;
}

/** Whether a record is of a folder that is a repository of its own. */
export const isInnerRepository = (file: Partial<UnsavedFile>): boolean => file.file?.startsWith("repo:") ?? false;

/**
 * The unsaved folders that are repositories of their own: untracked ones, and
 * submodules that moved or hold unsaved work. Their branches, stash and ignored
 * files are on no list here, so nobody could say they are as they were.
 */
export async function unsavedRepositories(
  projectDir: string, recorded: readonly UnsavedFile[], env?: NodeJS.ProcessEnv,
): Promise<string[]> {
  // A submodule's own settings can keep its unsaved files out of `git status`.
  const lines = await readList(
    projectDir, ["status", "--porcelain=v2", "-z", "--untracked-files=no", "--no-renames", "--ignore-submodules=none"], env,
  );
  const submodules = lines.map((line) => splitFields(line, line.startsWith("u ") ? 10 : 8))
    .filter((fields) => fields[2]!.startsWith("S")).map((fields) => fields.at(-1)!);
  return [...new Set([...recorded.filter(isInnerRepository).map((file) => file.path), ...submodules])].sort();
}

/** What the functions below need of a record; a bare path is one of a file. */
type RecordedPath = Pick<UnsavedFile, "path"> & Partial<UnsavedFile>;

/**
 * Whether a path belongs to the recorded files. What is in a recorded
 * repository of its own does, also when it is no longer one and git lists its
 * files one by one.
 */
export function recordedPaths(recorded: readonly RecordedPath[]): (path: string) => boolean {
  const paths = new Set(recorded.map((file) => file.path));
  const folders = recorded.filter(isInnerRepository).map((file) => `${file.path}/`);
  return (path) => paths.has(path) || folders.some((folder) => path.startsWith(folder));
}

/** A recorded file and what git said about its index entry. */
export interface RecordedEntry extends UnsavedFile {
  staged: boolean;
  unstaged: boolean;
}

/** An entry as it goes onto the run's record. */
export const asUnsavedFile = ({ staged: _staged, unstaged: _unstaged, ...file }: RecordedEntry): UnsavedFile => file;

/** Throw when `projectDir` is in a repository git refuses to read, which is not the same as none. */
export function refuseUnansweredRepository(projectDir: string): void {
  for (let at = resolve(projectDir), up = dirname(at); ; at = up, up = dirname(at)) {
    if (existsSync(join(at, ".git"))) throw new UnsavedFilesUncheckedError(new Error(`git could not read the repository at ${at}`));
    if (up === at) return;
  }
}

/**
 * {@link recordUnsavedFiles}, with what git said of each. A path `wanted`
 * refuses is not read.
 */
export async function recordUnsavedEntries(
  projectDir: string,
  wanted: (path: string) => boolean = () => true,
  asked?: AskedEntries,
): Promise<RecordedEntry[]> {
  const { root, trackMode, inRepository } = await readTreeFacts(projectDir, GIT_TIMEOUT);
  if (!inRepository) {
    refuseUnansweredRepository(projectDir);
    return [];
  }
  const { entries, marked } = await listAllEntries(projectDir, root, wanted, asked);
  const named = new Map<string, number>();
  for (const { path } of entries) named.set(fold(path), (named.get(fold(path)) ?? 0) + 1);
  const recorded: RecordedEntry[] = [];
  const unreadable: string[] = [];
  let cause: unknown;
  for (const { path, index, staged, unstaged } of entries) {
    const flag = marked.get(path)?.flag;
    try {
      const isGone = await isBehindLink(root, path) || (named.get(fold(path))! > 1 && await goesByOtherCase(root, path));
      const file = isGone ? ABSENT : await hashUnsaved(join(root, path), trackMode);
      const entry = isGone ? undefined : await lstat(join(root, path)).catch(() => undefined);
      recorded.push({
        path, file, index, ...(flag ? { flag } : {}), ...(entry?.isFile() ? { mode: entry.mode & 0o7777 } : {}), staged, unstaged,
      });
    } catch (err) {
      if (!(err instanceof UnsavedFilesUnreadableError)) throw err;
      unreadable.push(path);
      cause = err.cause;
    }
  }
  if (unreadable.length > 0) throw new UnsavedFilesUnreadableError(unreadable, cause);
  return recorded;
}

/**
 * Record every unsaved file. Taken before the run's first write, so nothing of
 * the run's own is in it. Empty outside a repository, where no commit follows.
 * Throws when a file or the folder cannot be read.
 */
export async function recordUnsavedFiles(projectDir: string): Promise<UnsavedFile[]> {
  return (await recordUnsavedEntries(projectDir)).map(asUnsavedFile);
}

/**
 * The recorded files that are no longer as they were: other bytes, mode, link
 * target or index entry. One `git status` no longer lists is among them, since
 * it was deleted, committed or put back to what git has.
 */
export async function changedUnsavedFiles(
  projectDir: string,
  recorded: readonly UnsavedFile[],
  entries?: readonly DirtyEntry[],
): Promise<string[]> {
  if (recorded.length === 0) return [];
  const now = new Map((entries ?? await listDirtyEntries(projectDir)).map(({ path, index }): [string, IndexEntry] => [path, { index }]));
  const { root, trackMode } = await readTreeFacts(projectDir, GIT_TIMEOUT);
  // Git says nothing of a file it was told not to look at, so its entry is read.
  const marked = recorded.some((file) => file.flag) ? await readIndexEntries(root) : undefined;
  const changed: string[] = [];
  for (const record of recorded) {
    const { path, file, index, flag } = record;
    const entry = flag ? marked?.get(path) : now.get(path);
    const sameEntry = entry !== undefined && entry.index === index && entry.flag === flag;
    // One that can no longer be read is not known to be the same.
    if (!sameEntry || (await hashRecorded(root, record, trackMode).catch(() => "")) !== file) changed.push(path);
  }
  return changed;
}

/** `git diff` of the whole repository, whatever the person's settings say about the folder it runs in. */
const WHOLE_DIFF = ["-c", "diff.relative=false", "diff"];

/** Staged repository-relative paths, less the recorded ones. */
export async function stagedPathsExcept(projectDir: string, recorded: readonly RecordedPath[]): Promise<string[]> {
  const isTheirs = recordedPaths(recorded);
  return (await readList(projectDir, [...WHOLE_DIFF, "--cached", "--name-only", "-z", "--no-renames"]))
    .filter((path) => !isTheirs(path));
}

/** Paths HEAD holds otherwise than `from`, a commit or a tree. */
export function pathsChangedFrom(projectDir: string, from: string): Promise<string[]> {
  return readList(projectDir, [...WHOLE_DIFF, "--name-only", "-z", "--no-renames", from, "HEAD"]);
}

/**
 * The dirty files under `projectPaths` (project-relative files or directories)
 * that the run may stage and commit, project-relative, with the pathspecs that
 * do it. The record is what a wholesale `git add <directory>` cannot respect.
 */
export async function dirtyPathsExcept(
  projectDir: string,
  projectPaths: readonly string[],
  recorded: readonly UnsavedFile[],
): Promise<{ paths: string[]; add: string[]; commit: string[] }> {
  const prefix = await repoRelativePrefix(projectDir);
  const isTheirs = recordedPaths(recorded);
  const patterns = projectPaths.flatMap((path) => [path, `${path.replace(/\/$/, "")}/`]);
  const own = (await listDirtyEntries(projectDir)).map((entry) => entry.path)
    .filter((path) => !isTheirs(path) && matchesProjectPath(path, patterns, prefix));
  return { paths: own.map((path) => path.slice(prefix.length)), ...(await repairPathspecs(projectDir, own)) };
}

/**
 * Putting a person's files back from the copy a `--keep-unsaved` run made
 * (unsaved-copy.ts): the file as it was, with its mode and its index entry.
 * What stands there at that moment goes into the same copy first, under
 * `replaced/<n>/`, so putting back loses nothing either.
 *
 * @module hench/process/unsaved-put-back
 */

import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { chmod, copyFile, lstat, mkdir, mkdtemp, readdir, readFile, readlink, rename, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { getCurrentHead } from "./exec.js";
import { execCheckedGit, NO_HOOKS } from "./git-mutation.js";
import { readKnownTree } from "./known-tree.js";
import { ABSENT, repoPathspec } from "./tree-files.js";
import {
  copyDir, copyTree, entryObjects, writeCopies, writeList, type CopiedFile, type CopyList,
} from "./unsaved-copy.js";
import {
  goesByOtherCase, hashFile, hashRecorded, hashUnsaved, INTENT_TO_ADD, LIST_BUFFER, listDirtyEntries, listInnerFiles,
  readCommitEntries, readIndexEntries, readList, UnsavedFilesUncheckedError, UnsavedFilesUnreadableError,
  type IndexEntry, type RecordedEntry,
} from "./unsaved-files.js";
import { objectId } from "./unsaved-history.js";
import { otherModes } from "./unsaved-modes.js";

const GIT_TIMEOUT = 30_000;
const REMOVAL = { recursive: true, force: true, maxRetries: 3, retryDelay: 50 };

/** A copied file against the folder as it is now. */
export interface CopyState {
  path: string;
  kind: CopiedFile["kind"];
  /** The file: as it was, holding something else, or not there any more; unknown for one git ignored, of which there is no copy. */
  file: "same" | "changed" | "gone" | "unknown";
  /** Its index entry. */
  index: "same" | "changed";
}

const exists = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);

/** An index entry, `""` for none: git gives zeros for one while HEAD has the file. */
export const bareEntry = (index: string): string => (/^0+ 0+( S\S*)?$/.test(index) ? "" : index);

/**
 * The index entry a file goes back to. One the person had not staged had HEAD's,
 * so it gets HEAD's of now: with the old one it would look staged, and the next
 * commit would undo what others committed since.
 */
export function entryBack(file: CopiedFile, committed: ReadonlyMap<string, string>): string {
  const now = committed.get(file.path) ?? "";
  if (file.staged || (file.index === INTENT_TO_ADD && now === "")) return bareEntry(file.index);
  return now;
}

/**
 * What the commit HEAD is at holds; nothing before a first commit. Throws when
 * git does not say: every file would count as new, and lose its index entry.
 */
export async function readHead(root: string): Promise<Map<string, string>> {
  const head = await execCheckedGit(root, ["rev-parse", "-q", "--verify", "HEAD"], GIT_TIMEOUT, undefined, { hooksPath: NO_HOOKS })
    // It ends with 1 when there is no commit yet.
    .then(({ stdout }) => stdout.trim(), (err: { code?: unknown }) => {
      if (err.code === 1) return undefined;
      throw new UnsavedFilesUncheckedError(err);
    });
  return readCommitEntries(root, head);
}

/** Instead of a hash: what stands there cannot be read. */
const UNREAD = "unread";

/** What `read` gives, or `otherwise` when a file or folder in it cannot be read. */
async function ifReadable<T>(read: Promise<T>, otherwise: T): Promise<T> {
  try {
    return await read;
  } catch (err) {
    if (err instanceof UnsavedFilesUnreadableError) return otherwise;
    throw err;
  }
}

/** The records of `files` as they stand in the folder now. One that cannot be read does not keep the others from being told. */
export async function readNow(
  projectDir: string, files: ReadonlyArray<Pick<CopiedFile, "path" | "file" | "ignored">>,
): Promise<Map<string, RecordedEntry>> {
  const { root, trackMode } = await readKnownTree(projectDir);
  const dirty = new Map((await ifReadable(listDirtyEntries(projectDir), [])).map((entry) => [entry.path, entry]));
  const all = await readIndexEntries(root);
  const now = new Map<string, RecordedEntry>();
  for (const { path, file, ignored } of files) {
    const entry = dirty.get(path);
    const flag = all.get(path)?.flag;
    const mark = ignored ? { ignored } : {};
    now.set(path, {
      path,
      file: await ifReadable(hashRecorded(root, { path, file, ...mark }, trackMode), UNREAD),
      ...mark,
      index: entry?.index ?? all.get(path)?.index ?? "",
      ...(flag ? { flag } : {}),
      staged: entry?.staged ?? false,
      // One git was told not to look at may differ from the index without git saying so.
      unstaged: entry?.unstaged || flag !== undefined,
    });
  }
  return now;
}

/** Whether a file's index entry is the one it goes back to. */
export const sameEntry = (was: CopiedFile, is: IndexEntry, committed: ReadonlyMap<string, string>): boolean =>
  entryBack(was, committed) === bareEntry(is.index)
  // A file the index does not have can't be marked in it.
  && (entryBack(was, committed) === "" ? undefined : was.flag) === is.flag;

/** Each copied file against the folder as it is now. Only reads. */
export async function readCopyStates(projectDir: string, files: readonly CopiedFile[]): Promise<CopyState[]> {
  const now = await readNow(projectDir, files);
  const { root } = await readKnownTree(projectDir);
  const otherMode = await otherModes(root, files);
  const committed = await readHead(root);
  return files.map((file) => {
    const is = now.get(file.path)!;
    const same = is.file === file.file && !otherMode.has(file.path);
    return {
      path: file.path,
      kind: file.kind,
      file: file.ignored ? "unknown" : same ? "same" : is.file === ABSENT ? "gone" : "changed",
      index: sameEntry(file, is, committed) ? "same" : "changed",
    };
  });
}

/** The folders a path is in, outermost first. */
const foldersOf = (path: string): string[] =>
  path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));

const isAboveOrBelow = (a: string, b: string): boolean => a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

/** A staged file without content: nothing of it can be lost, and git may not hold the object. */
const EMPTY = new Set([objectId(Buffer.alloc(0), "sha1"), objectId(Buffer.alloc(0), "sha256")]);

/**
 * What is staged where one of `files` goes: in a folder of its name, or as a
 * file in place of a folder it is in. Git drops those entries when it takes the
 * file's, and a staged version may be nowhere else. `unsettled`: those a
 * conflict left with more than one version.
 */
async function readStagedAround(
  projectDir: string, files: readonly CopiedFile[], committed: ReadonlyMap<string, string>,
): Promise<{ entries: RecordedEntry[]; unsettled: string[] }> {
  const { root, trackMode } = await readKnownTree(projectDir);
  const names = new Set(files.map((file) => file.path));
  const above = new Set(files.flatMap((file) => foldersOf(file.path)));
  const isAround = (path: string): boolean =>
    !names.has(path) && (above.has(path) || foldersOf(path).some((folder) => names.has(folder)));
  const entries: RecordedEntry[] = [];
  for (const [path, { index, flag }] of await readIndexEntries(root)) {
    if (index === committed.get(path) || !isAround(path)) continue;
    entries.push({
      path,
      file: await ifReadable(hashUnsaved(join(root, path), trackMode), UNREAD),
      index,
      ...(flag ? { flag } : {}),
      staged: true,
      // Its staged version is kept whatever the folder holds.
      unstaged: !EMPTY.has(index.split(" ")[1]!),
    });
  }
  const unmerged = (await readList(root, ["ls-files", "-u", "-z"])).map((line) => line.slice(line.indexOf("\t") + 1));
  return { entries, unsettled: [...new Set(unmerged)].filter(isAround) };
}

/** Whether the parts of the path above a file are folders; the first that is not, project path. */
async function blockedBy(root: string, path: string): Promise<string | undefined> {
  const parts = path.split("/").slice(0, -1);
  for (let i = 1; i <= parts.length; i++) {
    const above = parts.slice(0, i).join("/");
    const entry = await lstat(join(root, above)).catch(() => undefined);
    if (!entry) return undefined;
    if (!entry.isDirectory()) return above;
  }
  return undefined;
}

/** Move `path` out of the folder into `replaced`, whatever it is. */
async function moveAside(root: string, replaced: string, path: string): Promise<void> {
  const from = join(root, path);
  const to = join(replaced, "in-the-way", path);
  await mkdir(dirname(to), { recursive: true });
  if ((await lstat(from)).isDirectory()) await copyTree(from, to);
  else if ((await lstat(from)).isSymbolicLink()) await symlink(await readlink(from, { encoding: "buffer" }), to);
  else await copyFile(from, to, constants.COPYFILE_FICLONE);
  await rm(from, REMOVAL);
}

/** Move a file that cannot be read, and so not copied, out of the folder into `replaced`. */
async function moveUnread(root: string, replaced: string, path: string): Promise<void> {
  const to = join(replaced, "files", path);
  await mkdir(dirname(to), { recursive: true });
  await rename(join(root, path), to);
}

/** Name in a save point or copy of the file that is about to be put in place. */
export const WAITING = ".waiting";

/**
 * What {@link putLeaf} calls a file beside `absPath` before it takes its place.
 * `id` is one of ours, so nobody else's file has the name.
 */
export const besideName = (absPath: string, id: string): string => join(dirname(absPath), `.ndx-${id}`);

export interface PutOptions {
  /**
   * Where the file is made before it takes its place: a path inside git's own
   * folder, so that no `git add -A` meanwhile finds it. On another disk than
   * the project it is made beside its place after all.
   */
  waiting?: string;
  /** Can still throw right before it takes its place. */
  check?: () => Promise<void>;
  id?: string;
}

/** Put one file or link in place, whole: a reader sees the old one or the new one. */
export async function putLeaf(
  from: string, to: string, mode: number | null, { waiting, check, id = randomUUID() }: PutOptions = {},
): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  const putBy = async (made: string): Promise<void> => {
    try {
      await rm(made, REMOVAL);
      const entry = await lstat(from);
      if (entry.isSymbolicLink()) await symlink(await readlink(from, { encoding: "buffer" }), made);
      else {
        await copyFile(from, made, constants.COPYFILE_FICLONE);
        await chmod(made, mode ?? entry.mode & 0o7777);
      }
      await check?.();
      await rename(made, to);
    } catch (err) {
      await rm(made, REMOVAL);
      throw err;
    }
  };
  if (waiting === undefined) return putBy(besideName(to, id));
  await putBy(waiting).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "EXDEV") throw err;
    return putBy(besideName(to, id));
  });
}

/** Run a git command that runs none of the repository's hooks. */
export async function withoutHooks<T>(use: (hooksPath: string) => Promise<T>): Promise<T> {
  const empty = await mkdtemp(join(tmpdir(), "ndx-no-hooks-"));
  try {
    return await use(empty);
  } finally {
    await rm(empty, REMOVAL);
  }
}

/** A file whose index entry goes back to `index`, with the marks it had. */
export interface IndexChange {
  file: Pick<CopiedFile, "path" | "flag" | "objects">;
  index: string;
}

/** The lines `git update-index --index-info` reads for one entry. */
function indexInfo({ file: { path }, index }: IndexChange): string[] {
  const fields = index.split(" ");
  if (index === INTENT_TO_ADD || index === "" || (fields.length !== 6 && /^0+ /.test(index))) return [];
  if (fields.length !== 6) return [`${index} 0\t${path}\0`];
  return [0, 1, 2].filter((i) => !/^0+$/.test(fields[i]!)).map((i) => `${fields[i]} ${fields[i + 3]} ${i + 1}\t${path}\0`);
}

/** Set index entries, in the index `env` names; `dir` is the copy the files are in. */
export async function putEntries(dir: string, root: string, changes: readonly IndexChange[], env?: NodeJS.ProcessEnv): Promise<void> {
  await withoutHooks(async (hooksPath) => {
    const git = (args: string[], input?: string) =>
      execCheckedGit(root, args, GIT_TIMEOUT, env, { hooksPath, ...(input === undefined ? {} : { input, maxBuffer: LIST_BUFFER }) });
    const forPaths = async (args: string[], of: readonly IndexChange[]): Promise<void> => {
      if (of.length > 0) await git(["update-index", ...args, "-z", "--stdin"], of.map(({ file }) => `${file.path}\0`).join(""));
    };
    const needed = changes.flatMap(({ file, index }) => entryObjects(index).map((id) => ({ file, id })));
    const known = needed.length > 0
      ? (await git(["cat-file", "--batch-check"], needed.map(({ id }) => `${id}\n`).join(""))).stdout.split("\n") : [];
    for (const [i, { file, id }] of needed.entries()) {
      if (!known[i]!.endsWith(" missing")) continue;
      // Git may have dropped an object nothing named any more.
      const saved = file.objects?.includes(id);
      const again = saved
        ? await git(["hash-object", "-w", "--no-filters", "--", join(dir, "index", id)])
        : await git(["hash-object", "-w", `--path=${file.path}`, "--", join(dir, "files", file.path)]);
      if (again.stdout.trim() !== id) throw new Error("its staged version is no longer in git");
    }
    await forPaths(["--force-remove"], changes);
    const lines = changes.flatMap(indexInfo);
    if (lines.length > 0) await git(["update-index", "--add", "--replace", "-z", "--index-info"], lines.join(""));
    for (const { file, index } of changes) {
      if (index === INTENT_TO_ADD) await git(["add", "-N", "-f", "--", repoPathspec(file.path)]);
    }
    // An entry that is gone has no marks.
    const marked = changes.filter(({ file, index }) => file.flag && bareEntry(index) !== "");
    await forPaths(["--assume-unchanged"], marked.filter(({ file }) => /[a-z]/.test(file.flag!)));
    await forPaths(["--skip-worktree"], marked.filter(({ file }) => /s/i.test(file.flag!)));
  });
}

/**
 * How many files each time of putting back kept in the copy: what stood in the
 * folder or was staged, edits made after the build among them.
 */
export async function countReplaced(projectDir: string, run: string): Promise<number> {
  const dir = join(copyDir(projectDir, run), "replaced");
  // By path: one can be there as it was copied, as it was moved out of the way, and as it was staged.
  const kept = new Set<string>();
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => [])) {
    const [time, within, ...folders] = relative(dir, entry.parentPath).split(sep);
    if (!entry.isDirectory() && (within === "files" || within === "in-the-way")) kept.add([time, ...folders, entry.name].join("/"));
  }
  for (const time of await readdir(dir).catch(() => [])) {
    // Without a list only the files themselves are counted: putting back was stopped before it was written.
    const files = await readFile(join(dir, time, "list.json"), "utf-8")
      .then((text) => (JSON.parse(text) as Pick<CopyList, "files">).files, () => []);
    for (const file of files) if (file.objects?.length) kept.add(`${time}/${file.path}`);
  }
  return kept.size;
}

/** Set the index entries of `files` of a copy to what they were, where they differ. The files stay as they are. */
export async function putIndexEntries(projectDir: string, list: CopyList, files: readonly CopiedFile[]): Promise<void> {
  if (files.length === 0) return;
  const { root } = await readKnownTree(projectDir);
  const now = await readNow(projectDir, files);
  const committed = await readHead(root);
  for (const file of files) {
    if (sameEntry(file, now.get(file.path)!, committed)) continue;
    await putEntries(copyDir(projectDir, list.run), root, [{ file, index: entryBack(file, committed) }]);
  }
}

async function putFile(dir: string, root: string, replaced: string, file: CopiedFile): Promise<void> {
  const to = join(root, file.path);
  const blocked = await blockedBy(root, file.path);
  // Under a file nothing can be. That file may be the person's own, put back a moment ago.
  if (blocked && file.kind === "missing") return;
  if (blocked) await moveAside(root, replaced, blocked);
  const stands = await lstat(to).catch(() => undefined);
  if (file.kind === "missing") {
    // A plain folder there is no file of theirs, and was there or does not matter.
    if (stands && !(await goesByOtherCase(root, file.path)) && (!stands.isDirectory() || await listInnerFiles(to))) await rm(to, REMOVAL);
  } else {
    if (stands?.isDirectory()) await moveAside(root, replaced, file.path);
    await putLeaf(join(dir, "files", file.path), to, file.mode, { waiting: join(dir, WAITING) });
  }
}

export interface PutBackResult {
  /** Back as they were, file and index entry. */
  putBack: string[];
  /** Nothing to do. */
  alreadySame: string[];
  /**
   * Of these there is no copy, because git ignored them, so nobody can say
   * whether they are as they were. Only their index entry can be put back.
   */
  notKept: Array<{ path: string; index: "same" | "put-back" }>;
  /**
   * Of those three, the ones the project has another version of than when they
   * were copied, or may have: a commit of theirs would undo it.
   */
  newer: string[];
  failed: Array<{ path: string; reason: string }>;
}

/** Which paths the project may have another version of than the commit the folder was at when `list` was made. */
async function readNewer(root: string, list: CopyList, committed: ReadonlyMap<string, string>): Promise<(path: string) => boolean> {
  if (list.head === getCurrentHead(root)) return () => false;
  const before = await readCommitEntries(root, list.head).catch(() => undefined);
  // Git no longer has that commit, so nobody can say it is the same.
  if (!before) return () => true;
  const moved = [...new Set([...before.keys(), ...committed.keys()])].filter((path) => before.get(path) !== committed.get(path));
  // A file where a folder was, or the other way round, takes the place of all in it.
  return (path) => moved.some((other) => other === path || other.startsWith(`${path}/`) || path.startsWith(`${other}/`));
}

/**
 * Put `files` of a copy back. One that fails, or where what stands or is staged
 * in its place cannot be kept first, is left as it is and named, and the others go on.
 */
export async function putBack(projectDir: string, list: CopyList, files: readonly CopiedFile[]): Promise<PutBackResult> {
  const dir = copyDir(projectDir, list.run);
  const { root, trackMode } = await readKnownTree(projectDir);
  const result: PutBackResult = { putBack: [], alreadySame: [], notKept: [], newer: [], failed: [] };
  const committed = await readHead(root);
  const isNewer = await readNewer(root, list, committed);
  const now = await readNow(projectDir, files);
  const otherMode = await otherModes(root, files);
  const sameFile = (file: CopiedFile): boolean => now.get(file.path)!.file === file.file && !otherMode.has(file.path);
  const differ = files.filter((file) => {
    const same = sameFile(file) && sameEntry(file, now.get(file.path)!, committed);
    if (same && file.ignored) result.notKept.push({ path: file.path, index: "same" });
    else if (same) result.alreadySame.push(file.path);
    return !same;
  });
  result.newer.push(...files.filter((file) => !differ.includes(file)).map(({ path }) => path).filter(isNewer));
  if (differ.length === 0) return result;

  await mkdir(join(dir, "replaced"), { recursive: true });
  const taken = (await readdir(join(dir, "replaced"))).map(Number).filter(Number.isInteger);
  const replaced = join(dir, "replaced", String(Math.max(0, ...taken) + 1));
  await mkdir(replaced);
  // Before the first write, everything that stands there and can be read.
  const failed = new Set<string>();
  const fail = (path: string, err: Error): void => {
    failed.add(path);
    result.failed.push({ path, reason: err.message });
  };
  const readable = differ.map((file) => now.get(file.path)!).filter((entry) => entry.file !== UNREAD);
  /** What is at `path` cannot be kept, so nothing may take its place. */
  const refuse = (path: string, err: Error): void => {
    for (const file of differ) {
      if (failed.has(file.path)) continue;
      if (file.path === path) fail(path, err);
      else if (isAboveOrBelow(file.path, path)) {
        fail(file.path, new Error(`${path} is in its place and could not be kept first: ${err.message}`));
      }
    }
  };
  const around = await readStagedAround(projectDir, differ, committed);
  for (const path of around.unsettled) refuse(path, new Error("it has a conflict that is not settled"));
  const standing = await writeCopies(projectDir, replaced, [...readable, ...around.entries], refuse);
  await writeList(replaced, { version: 1, createdAt: new Date().toISOString(), files: standing });

  for (const file of differ) {
    if (failed.has(file.path)) continue;
    try {
      // For one that was missing the copy holds nothing, or the folder that was in its place.
      if (file.kind !== "missing" && await hashFile(join(dir, "files", file.path), trackMode) !== file.file) {
        throw new Error("the copy of it was changed since it was made");
      }
      const standing = now.get(file.path)!;
      const kept = standing.file;
      if (kept === UNREAD) await moveUnread(root, replaced, file.path);
      // One that is gone by now was moved with the folder it was in, or holds nothing to lose.
      else if (![kept, ABSENT].includes(await hashRecorded(root, standing, trackMode))) {
        throw new Error("it changed while files were being put back");
      }
      if (!sameFile(file)) await putFile(dir, root, replaced, file);
      if (!sameEntry(file, now.get(file.path)!, committed)) await putEntries(dir, root, [{ file, index: entryBack(file, committed) }]);
    } catch (err) {
      fail(file.path, err as Error);
    }
  }
  const done = differ.filter((file) => !failed.has(file.path));
  const states = await readCopyStates(projectDir, done).catch((err: unknown) => {
    if (!(err instanceof UnsavedFilesUncheckedError)) throw err;
    const unsure = new Error("git did not say whether it is as it was after it was put back. Try again to check it");
    for (const { path } of done) fail(path, unsure);
    return [];
  });
  for (const { path, file, index } of states) {
    if (index !== "same" || (file !== "same" && file !== "unknown")) fail(path, new Error("it is still not as it was"));
    else if (file === "unknown") result.notKept.push({ path, index: "put-back" });
    else result.putBack.push(path);
  }
  result.newer.push(...done.map(({ path }) => path).filter((path) => !failed.has(path) && isNewer(path)));
  return result;
}

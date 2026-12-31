/**
 * Putting a person's files back from the copy a `--keep-unsaved` run made
 * (unsaved-copy.ts): the file as it was, with its mode and its index entry.
 * What stands there at that moment goes into the same copy first, under
 * `replaced/<n>/`, so putting back loses nothing either.
 *
 * @module hench/process/unsaved-put-back
 */

import { constants } from "node:fs";
import { chmod, copyFile, lstat, mkdir, mkdtemp, readdir, readlink, rename, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { getCurrentHead } from "./exec.js";
import { execCheckedGit } from "./git-mutation.js";
import { ABSENT, readTreeFacts, repoPathspec } from "./tree-files.js";
import {
  copyDir, copyTree, entryObjects, gitDirOf, gitdirAside, otherModes, writeCopies, writeList, type CopiedFile, type CopyList,
} from "./unsaved-copy.js";
import {
  hashFile, hashUnsaved, INTENT_TO_ADD, isInnerRepository, listDirtyEntries, listInnerFiles, readIndexEntries, type RecordedEntry,
} from "./unsaved-files.js";

const GIT_TIMEOUT = 30_000;
const REMOVAL = { recursive: true, force: true, maxRetries: 3, retryDelay: 50 };

/** A copied file against the folder as it is now. */
export interface CopyState {
  path: string;
  kind: CopiedFile["kind"];
  /** The file: as it was, holding something else, or not there any more. */
  file: "same" | "changed" | "gone";
  /** Its index entry. */
  index: "same" | "changed";
}

const exists = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);

/**
 * Mode and commit of a submodule's entry; what git says about its content is in
 * its hash. `""` for no entry: git gives zeros for one while HEAD has the file.
 */
const bareEntry = (index: string): string => {
  if (/^0+ 0+( S\S*)?$/.test(index)) return "";
  return index.startsWith("160000 ") ? index.split(" ").slice(0, 2).join(" ") : index;
};

/** The records of `files` as they stand in the folder now. */
async function readNow(projectDir: string, files: readonly CopiedFile[]): Promise<Map<string, RecordedEntry>> {
  const { root, trackMode } = await readTreeFacts(projectDir);
  const dirty = new Map((await listDirtyEntries(projectDir)).map((entry) => [entry.path, entry]));
  const all = await readIndexEntries(root);
  const now = new Map<string, RecordedEntry>();
  for (const { path } of files) {
    const entry = dirty.get(path);
    const flag = all.get(path)?.flag;
    now.set(path, {
      path,
      file: await hashUnsaved(join(root, path), trackMode),
      index: entry?.index ?? all.get(path)?.index ?? "",
      ...(flag ? { flag } : {}),
      staged: entry?.staged ?? false,
      // One git was told not to look at may differ from the index without git saying so.
      unstaged: entry?.unstaged || flag !== undefined,
    });
  }
  return now;
}

const sameEntry = (was: CopiedFile, is: RecordedEntry): boolean =>
  bareEntry(was.index) === bareEntry(is.index) && was.flag === is.flag;

/** Each copied file against the folder as it is now. Only reads. */
export async function readCopyStates(projectDir: string, files: readonly CopiedFile[]): Promise<CopyState[]> {
  const now = await readNow(projectDir, files);
  const otherMode = await otherModes((await readTreeFacts(projectDir)).root, files);
  return files.map((file) => {
    const is = now.get(file.path)!;
    const same = is.file === file.file && !otherMode.has(file.path);
    return {
      path: file.path,
      kind: file.kind,
      file: same ? "same" : is.file === ABSENT ? "gone" : "changed",
      index: sameEntry(file, is) ? "same" : "changed",
    };
  });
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

/** Put one file or link in place, whole: a reader sees the old one or the new one. */
async function putLeaf(from: string, to: string, mode: number | null): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  const beside = `${to}.ndx-${process.pid}`;
  await rm(beside, REMOVAL);
  const entry = await lstat(from);
  if (entry.isSymbolicLink()) await symlink(await readlink(from, { encoding: "buffer" }), beside);
  else {
    await copyFile(from, beside, constants.COPYFILE_FICLONE);
    await chmod(beside, mode ?? entry.mode & 0o7777);
  }
  await rename(beside, to);
}

/** Files under `dir`, relative; its own git directory left out. */
async function filesBelow(dir: string, at = dir): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(at, { withFileTypes: true })) {
    if (at === dir && entry.name === ".git") continue;
    const path = join(at, entry.name);
    if (entry.isDirectory()) found.push(...await filesBelow(dir, path));
    else found.push(relative(dir, path));
  }
  return found;
}

/** Put a repository of its own back: its git directory, its files, and nothing git lists that it did not hold. */
async function putInnerRepository(dir: string, root: string, file: CopiedFile): Promise<void> {
  const from = join(dir, "files", file.path);
  const to = join(root, file.path);
  await mkdir(to, { recursive: true });
  await rm(join(to, ".git"), REMOVAL);
  if ((await lstat(join(from, ".git"))).isDirectory()) await copyTree(join(from, ".git"), join(to, ".git"));
  else {
    await putLeaf(join(from, ".git"), join(to, ".git"), null);
    const gitDir = await gitDirOf(to);
    const aside = gitdirAside(dir, file.path);
    for (const name of ["HEAD", "index"]) if (await exists(join(aside, name))) await putLeaf(join(aside, name), join(gitDir, name), null);
    // HEAD names a branch, and the branch may have moved.
    if (file.head && getCurrentHead(to) !== file.head) {
      await withoutHooks((hooksPath) => execCheckedGit(to, ["update-ref", "HEAD", file.head!], GIT_TIMEOUT, undefined, { hooksPath }));
    }
  }
  const held = await filesBelow(from);
  const kept = new Set(held.map((path) => path.replaceAll("\\", "/")));
  for (const { path } of (await listInnerFiles(to)) ?? []) {
    const isKept = kept.has(path) || held.some((other) => other.replaceAll("\\", "/").startsWith(`${path}/`));
    if (!isKept) await rm(join(to, path), REMOVAL);
  }
  for (const path of held) await putLeaf(join(from, path), join(to, path), null);
}

/** Run a git command that runs none of the repository's hooks. */
async function withoutHooks<T>(use: (hooksPath: string) => Promise<T>): Promise<T> {
  const empty = await mkdtemp(join(tmpdir(), "ndx-no-hooks-"));
  try {
    return await use(empty);
  } finally {
    await rm(empty, REMOVAL);
  }
}

/** Set a file's index entry to what it was. */
async function putIndexEntry(dir: string, root: string, file: CopiedFile): Promise<void> {
  const { path, flag } = file;
  const index = bareEntry(file.index);
  await withoutHooks(async (hooksPath) => {
    const git = (args: string[], input?: string) =>
      execCheckedGit(root, args, GIT_TIMEOUT, undefined, { hooksPath, ...(input === undefined ? {} : { input }) });
    for (const id of entryObjects(index)) {
      if (await git(["cat-file", "-e", id]).then(() => true, () => false)) continue;
      // Git may have dropped an object nothing named any more.
      const saved = file.objects?.includes(id);
      const again = saved
        ? await git(["hash-object", "-w", "--no-filters", "--", join(dir, "index", id)])
        : await git(["hash-object", "-w", `--path=${path}`, "--", join(dir, "files", path)]);
      if (again.stdout.trim() !== id) throw new Error("its staged version is no longer in git");
    }
    await git(["update-index", "--force-remove", "-z", "--stdin"], `${path}\0`);
    const fields = index.split(" ");
    if (index === INTENT_TO_ADD) await git(["add", "-N", "-f", "--", repoPathspec(path)]);
    else if (fields.length === 6) {
      const stages = [0, 1, 2].filter((i) => !/^0+$/.test(fields[i]!)).map((i) => `${fields[i]} ${fields[i + 3]} ${i + 1}\t${path}\0`);
      await git(["update-index", "-z", "--index-info"], stages.join(""));
    } else if (index !== "" && !/^0+ /.test(index)) {
      await git(["update-index", "--add", "--replace", "-z", "--index-info"], `${index} 0\t${path}\0`);
    }
    if (flag && /[a-z]/.test(flag)) await git(["update-index", "--assume-unchanged", "-z", "--stdin"], `${path}\0`);
    if (flag && /s/i.test(flag)) await git(["update-index", "--skip-worktree", "-z", "--stdin"], `${path}\0`);
  });
}

/** Set the index entries of `files` of a copy to what they were, where they differ. The files stay as they are. */
export async function putIndexEntries(projectDir: string, list: CopyList, files: readonly CopiedFile[]): Promise<void> {
  if (files.length === 0) return;
  const { root } = await readTreeFacts(projectDir);
  const now = await readNow(projectDir, files);
  for (const file of files) {
    if (!sameEntry(file, now.get(file.path)!)) await putIndexEntry(copyDir(projectDir, list.run), root, file);
  }
}

async function putFile(dir: string, root: string, replaced: string, file: CopiedFile): Promise<void> {
  const to = join(root, file.path);
  const blocked = await blockedBy(root, file.path);
  if (blocked) await moveAside(root, replaced, blocked);
  const stands = await lstat(to).catch(() => undefined);
  if (file.kind === "missing") {
    // A plain folder there is no file of theirs, and was there or does not matter.
    if (stands && (!stands.isDirectory() || await listInnerFiles(to))) await rm(to, REMOVAL);
  } else if (file.kind === "folder") {
    if (stands && !stands.isDirectory()) await rm(to, REMOVAL);
    else if (stands && !(await listInnerFiles(to))) await moveAside(root, replaced, file.path);
    await putInnerRepository(dir, root, file);
  } else {
    if (stands?.isDirectory()) await moveAside(root, replaced, file.path);
    await putLeaf(join(dir, "files", file.path), to, file.mode);
  }
}

export interface PutBackResult {
  /** Back as they were, file and index entry. */
  putBack: string[];
  /** Nothing to do. */
  alreadySame: string[];
  failed: Array<{ path: string; reason: string }>;
}

/** Put `files` of a copy back. One that fails is named and the others go on. */
export async function putBack(projectDir: string, list: CopyList, files: readonly CopiedFile[]): Promise<PutBackResult> {
  const dir = copyDir(projectDir, list.run);
  const { root, trackMode } = await readTreeFacts(projectDir);
  const result: PutBackResult = { putBack: [], alreadySame: [], failed: [] };
  const now = await readNow(projectDir, files);
  const otherMode = await otherModes(root, files);
  const sameFile = (file: CopiedFile): boolean => now.get(file.path)!.file === file.file && !otherMode.has(file.path);
  const differ = files.filter((file) => {
    const same = sameFile(file) && sameEntry(file, now.get(file.path)!);
    if (same) result.alreadySame.push(file.path);
    return !same;
  });
  if (differ.length === 0) return result;

  await mkdir(join(dir, "replaced"), { recursive: true });
  const taken = (await readdir(join(dir, "replaced"))).map(Number).filter(Number.isInteger);
  const replaced = join(dir, "replaced", String(Math.max(0, ...taken) + 1));
  await mkdir(replaced);
  // All of it before the first write: one that cannot be kept stops everything.
  const standing = await writeCopies(projectDir, replaced, differ.map((file) => now.get(file.path)!));
  await writeList(replaced, { version: 1, createdAt: new Date().toISOString(), files: standing });

  for (const file of differ) {
    try {
      if (!isInnerRepository(file) && await hashFile(join(dir, "files", file.path), trackMode) !== file.file) {
        throw new Error("the copy of it was changed since it was made");
      }
      if (!sameFile(file)) await putFile(dir, root, replaced, file);
      if (!sameEntry(file, now.get(file.path)!)) await putIndexEntry(dir, root, file);
    } catch (err) {
      result.failed.push({ path: file.path, reason: (err as Error).message });
    }
  }
  const failed = new Set(result.failed.map((file) => file.path));
  for (const state of await readCopyStates(projectDir, differ.filter((file) => !failed.has(file.path)))) {
    if (state.file === "same" && state.index === "same") result.putBack.push(state.path);
    else result.failed.push({ path: state.path, reason: "it is still not as it was" });
  }
  return result;
}

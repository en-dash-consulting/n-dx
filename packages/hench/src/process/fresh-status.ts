/**
 * What is unsaved in a folder, whatever git says it knows already. `git status`
 * calls a file unchanged without looking into it when its size and times are
 * those the index remembers, when it was told not to look, and when a filter of
 * the person's leaves the difference out. Here each file is looked into.
 *
 * For the save points (save-points.ts): a file that is wrongly called unchanged
 * is in no copy, and is lost when a step is set aside.
 *
 * @module hench/process/fresh-status
 */

import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { lstat, mkdtemp, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { isHenchRuntimeArtifact } from "../store/artifacts.js";
import { execCheckedGit, execGitMutation } from "./git-mutation.js";
import { writeGitVersion } from "./git-version.js";
import { copyIndex, withScratchIndex } from "./scratch-index.js";
import { PARTIAL_PREFIX } from "./unsaved-copy.js";
import {
  clearMarks, EMPTY_BLOBS, LIST_BUFFER, listDirtyEntries, readIndexEntries, type DirtyEntry, type IndexEntry,
} from "./unsaved-files.js";

/** Every file is read, and a filter may be a program that is started for each. */
const TIMEOUT = 600_000;

export interface FreshStatus {
  projectDir: string;
  root: string;
  /** The project's folder in the repository. Git is asked as usual about files outside it. */
  prefix: string;
  /** A folder of ours to write in. */
  dir: string;
  /** Names the index to ask by; default the real one. */
  env?: NodeJS.ProcessEnv;
}

/** Hash of a file, the same for either kind of line end. */
async function hashLines(absPath: string): Promise<string> {
  const hash = createHash("sha256");
  let held = false;
  for await (const chunk of createReadStream(absPath)) {
    const text: string = (held ? "\r" : "") + (chunk as Buffer).toString("latin1");
    held = text.endsWith("\r");
    hash.update((held ? text.slice(0, -1) : text).replaceAll("\r\n", "\n"), "latin1");
  }
  return hash.update(held ? "\r" : "").digest("hex");
}

/**
 * Those of `paths` git changes on the way in or out by more than line ends.
 * Not Git LFS: what it leaves out it can write again.
 */
async function listConverted(root: string, paths: readonly string[], env: NodeJS.ProcessEnv, noHooks: string): Promise<string[]> {
  if (paths.length === 0) return [];
  const { stdout } = await execCheckedGit(
    root, ["check-attr", "-z", "--stdin", "filter", "ident", "working-tree-encoding"], TIMEOUT, env,
    { hooksPath: noHooks, maxBuffer: LIST_BUFFER, input: paths.map((path) => `${path}\0`).join("") },
  );
  const fields = stdout.split("\0");
  const converted = new Set<string>();
  for (let i = 0; i + 2 < fields.length; i += 3) {
    if (!["unspecified", "unset", "lfs"].includes(fields[i + 2]!)) converted.add(fields[i]!);
  }
  return [...converted];
}

/** Those of the files `clean`, which git calls unchanged, that it could not write again as they are. */
async function listFilteredOut(
  { projectDir, root, dir }: FreshStatus, clean: readonly string[], attributes: readonly string[], env: NodeJS.ProcessEnv, noHooks: string,
): Promise<string[]> {
  const converted: string[] = [];
  for (const path of await listConverted(root, clean, env, noHooks)) {
    if ((await lstat(join(root, path)).catch(() => undefined))?.isFile()) converted.push(path);
  }
  if (converted.length === 0) return [];
  // By this name it is found when this process is killed.
  const into = await mkdtemp(join(dir, `${PARTIAL_PREFIX}${process.pid}-`));
  try {
    // A file that is not written because its filter fails is one git can't write again.
    const failed = await writeGitVersion({ projectDir, root, into, env, noHooks, paths: converted, attributes, strict: false })
      .then(() => false, () => true);
    const differ: string[] = [];
    for (const path of converted) {
      const written = join(into, path);
      if (failed && !existsSync(written)) differ.push(path);
      else if (await hashLines(written) !== await hashLines(join(root, path))) differ.push(path);
    }
    return differ;
  } finally {
    await rm(into, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
}

/** Every unsaved file, like `listDirtyEntries`, with each file of the project looked into. */
export async function listAfresh(asked: FreshStatus): Promise<DirtyEntry[]> {
  const { projectDir, root, prefix } = asked;
  return withScratchIndex(projectDir, async ({ index, realIndex, env, noHooks }) => {
    const source = asked.env?.GIT_INDEX_FILE ?? realIndex;
    if (existsSync(source)) await copyIndex(source, index);
    const ours = [...await readIndexEntries(root, env)]
      .filter(([path, entry]) => path.startsWith(prefix) && !entry.index.startsWith("160000 "));
    const marked = new Map<string, IndexEntry>(ours.filter(([, { flag }]) => flag));
    if (marked.size > 0) await clearMarks(root, [...marked.keys()], env, noHooks);
    // An entry that is set anew has no size and no times. One of `git add -N` would become an empty file's.
    const forget = ours.filter(([, entry]) => !EMPTY_BLOBS.has(entry.index.slice(7)));
    if (forget.length > 0) {
      await execGitMutation(root, ["update-index", "-z", "--index-info"], TIMEOUT, env, {
        hooksPath: noHooks, input: forget.map(([path, entry]) => `${entry.index} 0\t${path}\0`).join(""),
      });
    }

    const unsaved = await listDirtyEntries(projectDir, env, TIMEOUT);
    const listed: DirtyEntry[] = [];
    for (const entry of unsaved) {
      const isLeftOut = marked.has(entry.path) && !(await lstat(join(root, entry.path)).then(() => true, () => false));
      // One git was told not to look at and that is not there is what a sparse checkout looks like.
      if (!isLeftOut) listed.push(entry);
      else if (entry.staged) listed.push({ ...entry, unstaged: false });
    }

    const known = new Set(unsaved.map(({ path }) => path));
    const attributes = [...known].filter((path) => basename(path) === ".gitattributes");
    const clean = ours.map(([path]) => path).filter((path) => !known.has(path) && !isHenchRuntimeArtifact(path, prefix));
    const entries = new Map(ours);
    for (const path of await listFilteredOut(asked, clean, attributes, env, noHooks)) {
      listed.push({ path, staged: false, unstaged: true, index: entries.get(path)!.index });
    }
    return listed;
  });
}

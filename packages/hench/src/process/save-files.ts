/**
 * `hench unsaved save`: one commit of files the person chose, as they were
 * shown them, in their own name. Everything else in the folder and the index
 * stays as it is.
 *
 * The commit is made from an index of its own, and the project's hooks run as
 * for any commit. After them that index has to hold what was handed over: what
 * a hook added is taken out (`save-files-look.ts`), and where a hook changed a
 * file that is being saved there is no commit. The commits of a build are
 * another matter: those may hold no file of the person's (`unsaved-commits.ts`).
 *
 * @module hench/process/save-files
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { CommitNotLookedAtError, hasPreCommitHook } from "../guard/git-hooks.js";
import { isConflict } from "./busy-index.js";
import { exec, execStdout, getCurrentHead } from "./exec.js";
import { execGitMutation } from "./git-mutation.js";
import { operationName } from "./git-operation.js";
import { isInInnerRepository } from "./savable-files.js";
import { fingerprintAt, keepVersion, refuseNames } from "./save-files-back.js";
import { entriesIn, lookAtSave, type Entries } from "./save-files-look.js";
import {
  asRefusal, FilesNotSaved, gitUnread, reasonOf, SavePointRefused, type FileVersion, type RefusalCode,
} from "./save-point-refusal.js";
import { aloneInFolder, placeIn } from "./save-points.js";
import { copyIndex, withScratchIndex, type ScratchIndex } from "./scratch-index.js";
import { ABSENT } from "./tree-files.js";
import { clearMarks, INTENT_TO_ADD, listDirtyEntries, readCommitEntries } from "./unsaved-files.js";

const GIT_TIMEOUT = 120_000;
/** The project's hooks may run its tests. */
const COMMIT_TIMEOUT = 10 * 60_000;
/** How often the index is tried to be written after the commit, while something else uses it. */
const INDEX_TRIES = 25;
const INDEX_WAIT_MS = 200;

/** A file as the page showed it. `staged` names another staged version that may be replaced. */
export type FileToSave = Pick<FileVersion, "path" | "fingerprint" | "staged" | "mine">;

/** Makes the refusal of this save, with every file as it is now. */
type Refuse = (code: RefusalCode, message: string, files: readonly string[], cause?: unknown, advice?: string) => FilesNotSaved;

/** Those of `paths` that git ignores. One it tracks is not. */
async function ignoredAmong(root: string, paths: readonly string[]): Promise<string[]> {
  const result = await exec("git", ["check-ignore", "-z", "--stdin"], {
    cwd: root, timeout: GIT_TIMEOUT, input: paths.map((path) => `${path}\0`).join(""),
  });
  // Git answers 1 when it ignores none.
  if (!result.launched || (result.exitCode !== 0 && result.exitCode !== 1)) throw gitUnread(result.error);
  return result.stdout.split("\0").filter(Boolean);
}

/** Git makes up a name from the computer's when it has none, unless it is told not to. */
const ONLY_FROM_SETTINGS = ["-c", "user.useConfigOnly=true"];

/** `env` without the names a program that started this one may have set. */
function withoutNames(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !/^(?:GIT_(?:AUTHOR|COMMITTER)_(?:NAME|EMAIL|DATE)|EMAIL)$/.test(name)));
}

async function refuseWithoutName(root: string, refuse: Refuse): Promise<void> {
  for (const name of ["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"]) {
    const result = await exec("git", [...ONLY_FROM_SETTINGS, "var", name], { cwd: root, timeout: GIT_TIMEOUT, env: withoutNames(process.env) });
    if (!result.launched) throw gitUnread(result.error);
    if (result.exitCode !== 0) {
      throw refuse(
        "no-name", "Git has no name or email of yours to save this under.", [], result.error,
        "Set user.name and user.email in git's settings, then try again.",
      );
    }
  }
}

/** What is staged of each file, where that is neither what was last committed nor what the folder has. */
async function stagedOthers(
  projectDir: string, paths: readonly string[], handed: Entries, committed: Entries, index: Entries,
): Promise<Map<string, string>> {
  const announced = new Set((await listDirtyEntries(projectDir)).filter((entry) => entry.index === INTENT_TO_ADD).map(({ path }) => path));
  const others = new Map<string, string>();
  for (const path of paths) {
    const staged = index.get(path);
    if (staged === committed.get(path) || staged === handed.get(path) || (staged !== undefined && announced.has(path))) continue;
    others.set(path, staged ?? "deleted");
  }
  return others;
}

/** Set the entries of `paths` in the person's index to those of `from`. */
async function setEntries(root: string, paths: readonly string[], from: Entries, noHooks: string): Promise<void> {
  const input = paths.map((path) => `${from.get(path)!}\t${path}\0`).join("");
  for (let tries = 1; ; tries++) {
    try {
      return await execGitMutation(root, ["update-index", "-z", "--index-info"], GIT_TIMEOUT, undefined, { hooksPath: noHooks, input });
    } catch (err) {
      if (tries === INDEX_TRIES || !/index\.lock/.test(reasonOf(err))) throw err;
      await delay(INDEX_WAIT_MS);
    }
  }
}

/** The files' names. A control character, as a line break, is a space there. */
function messageFor(paths: readonly string[]): string {
  const names = paths.map((path) => path.replace(/\p{Cc}/gu, " "));
  return names.length === 1 ? `Save ${names[0]}\n` : `Save ${names.length} files\n\n${names.map((name) => `- ${name}\n`).join("")}`;
}

/** Fill the scratch index with the newest commit and the files as they are in the folder. */
async function handOver(
  root: string, head: string | undefined, paths: readonly string[], committed: Entries, scratch: ScratchIndex,
): Promise<void> {
  const git = (args: string[], input?: string): Promise<void> =>
    execGitMutation(root, args, GIT_TIMEOUT, scratch.env, { hooksPath: scratch.noHooks, ...(input === undefined ? {} : { input }) });
  const list = paths.map((path) => `${path}\0`).join("");
  // From a copy, so git knows which files are as they were without reading them all.
  if (head && existsSync(scratch.realIndex)) await copyIndex(scratch.realIndex, scratch.index);
  await git(head ? ["read-tree", "--reset", head] : ["read-tree", "--empty"]);
  // An entry git was told not to look at would not take the file. It stays there: git can take the mode and the line endings from it.
  const tracked = paths.filter((path) => committed.has(path));
  if (tracked.length > 0) await clearMarks(root, tracked, scratch.env, scratch.noHooks);
  await git(["update-index", "-z", "--add", "--replace", "--stdin"], list);
}

/** Those of `paths` that are in a folder by git's knowledge that is a file, or the reverse. */
function inTheWay(paths: readonly string[], index: Entries): string[] {
  const folders = new Set<string>();
  const above = (path: string): string[] => path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));
  for (const path of index.keys()) for (const folder of above(path)) folders.add(folder);
  return paths.filter((path) => folders.has(path) || above(path).some((folder) => index.has(folder)));
}

/**
 * Save `files` in one commit. `commit` is null when each of them was saved as
 * it is already. Every refusal is from before git makes the commit but
 * `not-noted`: the commit is there then, and the index could not be written.
 */
export async function saveFiles(projectDir: string, files: readonly FileToSave[]): Promise<{ commit: string | null; files: string[] }> {
  refuseNames(files);
  return aloneInFolder(projectDir, async () => {
    const { root, trackMode } = await placeIn(projectDir);
    const paths = files.map(({ path }) => path);
    const now: FileVersion[] = files.map(({ path, fingerprint, mine }) => ({ path, fingerprint, ...(mine ? { mine } : {}) }));
    const refuse: Refuse = (code, message, about, cause, advice) => new FilesNotSaved(code, message, about, now, cause, advice);
    /** Look at the files again, and name those that are not as they were shown. */
    const changedSince = async (): Promise<string[]> => {
      for (const [i, version] of now.entries()) {
        version.fingerprint = await fingerprintAt(root, trackMode, version.path);
        // What is there instead is theirs, unless a hook ran: then it is set again.
        if (version.fingerprint !== files[i]!.fingerprint) delete version.mine;
      }
      return files.filter(({ fingerprint }, i) => now[i]!.fingerprint !== fingerprint).map(({ path }) => path);
    };

    const operation = await operationName(projectDir);
    if (operation) {
      throw refuse("git-busy", `Git is in the middle of a ${operation} in this folder.`, [], undefined, "Finish it or cancel it, then try again.");
    }
    if ((await listDirtyEntries(projectDir)).some(isConflict)) {
      throw refuse("git-busy", "Files in this folder have conflicts that are not resolved.", [], undefined, "Resolve them, then try again.");
    }
    const inner = paths.filter((path) => isInInnerRepository(root, path));
    if (inner.length > 0) throw refuse("inner-repository", "These are in a git repository of their own.", inner);
    await changedSince();
    const gone = now.filter(({ fingerprint }) => fingerprint === ABSENT).map(({ path }) => path);
    if (gone.length > 0) throw refuse("deleted", "These files are not in the folder anymore.", gone);
    const ignored = await ignoredAmong(root, paths);
    if (ignored.length > 0) throw refuse("ignored", "Git is set to ignore these files.", ignored);

    return withScratchIndex(projectDir, async (scratch) => {
      const head = getCurrentHead(projectDir);
      const [committed, index] = [await readCommitEntries(root, head), await entriesIn(root)];
      const odd = inTheWay(paths, new Map([...committed, ...index]));
      if (odd.length > 0) throw refuse("in-the-way", "Git has a folder where these files are, or a file where their folder is.", odd);
      await handOver(root, head, paths, committed, scratch);
      const handed = await entriesIn(root, scratch.env);
      const others = await stagedOthers(projectDir, paths, handed, committed, index);
      // `staged` in an answer lets that version be replaced, so before `staged-other` it is only what they agreed to already.
      for (const [i, { path, staged }] of files.entries()) if (staged !== undefined && staged === others.get(path)) now[i]!.staged = staged;

      const changed = await changedSince();
      const isSecondPress = ({ path, staged }: FileToSave): boolean => staged !== undefined && others.has(path);
      const changedOnly = files.filter((file) => changed.includes(file.path) && !isSecondPress(file)).map(({ path }) => path);
      if (changedOnly.length > 0) {
        throw refuse("changed-since", "These files changed since they were shown.", changedOnly, undefined, "Look at them, then try again.");
      }
      const unasked = files.filter(({ path, staged }) => others.has(path) && (staged !== others.get(path) || changed.includes(path)));
      if (unasked.length > 0) {
        for (const version of now) if (others.has(version.path)) version.staged = others.get(version.path)!;
        throw refuse("staged-other", "Git has another version of these files staged.", unasked.map(({ path }) => path));
      }

      const saving = paths.filter((path) => handed.get(path) !== committed.get(path));
      if (saving.length > 0) {
        await refuseWithoutName(root, refuse);
        await commit({ projectDir, root, saving, head, handed, index, scratch, now, changedSince, refuse });
      }
      try {
        const restaged = paths.filter((path) => index.get(path) !== handed.get(path));
        if (restaged.length > 0) await setEntries(root, restaged, handed, scratch.noHooks);
      } catch (err) {
        // What is staged is only behind the commit now, so the next try may replace it without asking.
        for (const version of now) {
          const staged = index.get(version.path);
          if (staged !== handed.get(version.path)) version.staged = staged ?? "deleted";
        }
        throw refuse(
          "not-noted", "The files are saved, but git's list of what is staged could not be written.", paths, err,
          "Run `git status` to see how it stands.",
        );
      }
      return { commit: saving.length > 0 ? getCurrentHead(projectDir) ?? null : null, files: paths };
    });
  });
}

interface Saving {
  projectDir: string;
  root: string;
  saving: readonly string[];
  head: string | undefined;
  handed: Entries;
  /** What the person's own index held. */
  index: Entries;
  scratch: ScratchIndex;
  now: FileVersion[];
  changedSince(): Promise<string[]>;
  refuse: Refuse;
}

async function commit({ projectDir, root, saving, head, handed, index, scratch, now, changedSince, refuse }: Saving): Promise<void> {
  const mine = new Map<string, string>();
  // One that a hook changed an earlier time has the version from before that.
  for (const version of now) mine.set(version.path, version.mine ?? await keepVersion(root, version.path));
  const early = await changedSince();
  if (early.length > 0) throw refuse("changed-since", "These files changed since they were shown.", early, undefined, "Look at them, then try again.");

  const refuseChanged = async (cause?: unknown): Promise<void> => {
    const changed = await changedSince();
    if (changed.length === 0) return;
    for (const version of now) if (changed.includes(version.path)) version.mine = mine.get(version.path)!;
    throw refuse("hook-changed", "The project's own check changed these files, so nothing was saved.", changed, cause);
  };
  let hasLooked = false;
  const beforeCommit = async (indexFile: string): Promise<void> => {
    hasLooked = true;
    await refuseChanged();
    await lookAtSave({ root, indexFile, handed, index, saving, refuse });
    const staged = await entriesIn(root);
    const meanwhile = now.map(({ path }) => path).filter((path) => staged.get(path) !== index.get(path));
    if (getCurrentHead(projectDir) !== head || meanwhile.length > 0) {
      throw refuse("changed-meanwhile", "Something else was saved or staged in this project meanwhile.", meanwhile, undefined, "Try again.");
    }
  };
  try {
    await execGitMutation(
      projectDir, [...ONLY_FROM_SETTINGS, "commit", "-q", "--cleanup=whitespace", "-F", "-"], COMMIT_TIMEOUT, withoutNames(scratch.env),
      { beforeCommit, input: messageFor(saving) },
    );
  } catch (err) {
    if (err instanceof SavePointRefused) throw err;
    await refuseChanged(err);
    if (await isFromHook(projectDir, err, hasLooked)) {
      throw refuse("hook-refused", `The project's own check refused it: ${reasonOf(err)}.`, saving, err);
    }
    const { code, message, advice } = asRefusal(err);
    throw refuse(code, message, saving, err, advice);
  }
}

/** Git does not say whether a hook refused or it failed itself. Here it is a hook when one ran last and git names nothing of its own. */
async function isFromHook(projectDir: string, err: unknown, hasLooked: boolean): Promise<boolean> {
  if (err instanceof CommitNotLookedAtError || (err as { signal?: unknown }).signal) return false;
  if (!hasLooked) return hasPreCommitHook(projectDir);
  if (/failed to (?:sign|write)|\.lock'|cannot lock ref/.test(reasonOf(err))) return false;
  const hooks = (await execStdout("git", ["rev-parse", "--git-path", "hooks"], { cwd: projectDir, timeout: GIT_TIMEOUT })).trim();
  return ["prepare-commit-msg", "commit-msg"].some((name) => existsSync(resolve(projectDir, hooks, name)));
}

/**
 * `hench unsaved save`: one commit of files the person chose, as they were
 * shown them, in their own name. Everything else in the folder and the index
 * stays as it is.
 *
 * The commit is made from an index of its own, and the project's hooks run as
 * for any commit. After them that index has to hold what was handed over: what
 * a hook added is taken out (`save-files-look.ts`), and where a hook changed a
 * file that is being saved there is no commit. The person's index follows as
 * soon as the commit is there (`save-files-made.ts`), and an error git reports
 * after that does not undo the save. The commits of a build are another matter:
 * those may hold no file of the person's (`unsaved-commits.ts`).
 *
 * @module hench/process/save-files
 */

import { existsSync } from "node:fs";
import { CommitNotLookedAtError, hasHook } from "../guard/git-hooks.js";
import { isConflict } from "./busy-index.js";
import { exec, getCurrentHead } from "./exec.js";
import { execGitMutation } from "./git-mutation.js";
import { operationName } from "./git-operation.js";
import { isInInnerRepository } from "./savable-files.js";
import { fingerprintAt, keepVersion, refuseNames } from "./save-files-back.js";
import { entriesIn, lookAtSave, type Entries } from "./save-files-look.js";
import { commitMadeOn, isIndexLocked, messageFor, noteSaved } from "./save-files-made.js";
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
/** A hook that prints a lot is no reason to end git. */
const COMMIT_OUTPUT = 64 * 1024 * 1024;
/** `staged` of a file that git is told to take out of the project (`git rm --cached`). */
const TAKEN_OUT = "deleted";

/** A file as the page showed it. `staged` names another staged version that may be replaced. */
export type FileToSave = Pick<FileVersion, "path" | "fingerprint" | "staged" | "mine">;

/** Makes the refusal of this save, with every file as it is now. */
type Refuse = (code: RefusalCode, message: string, files: readonly string[], cause?: unknown, advice?: string) => FilesNotSaved;

/** Those of `paths` that git ignores. One it tracks is not. */
async function ignoredAmong(root: string, paths: readonly string[]): Promise<string[]> {
  // It takes a name that starts with a colon for a pattern, even when told to take names as they are, but not behind `./`.
  const here = "./";
  const result = await exec("git", ["check-ignore", "-z", "--stdin"], {
    cwd: root, timeout: GIT_TIMEOUT, input: paths.map((path) => `${here}${path}\0`).join(""),
  });
  // Git answers 1 when it ignores none.
  if (!result.launched || (result.exitCode !== 0 && result.exitCode !== 1)) throw gitUnread(result.error);
  return result.stdout.split("\0").filter(Boolean).map((path) => path.slice(here.length));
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

/** What the commit before `head` holds. */
async function entriesBefore(root: string, head: string): Promise<Entries> {
  const before = await exec("git", ["rev-parse", "--verify", "-q", `${head}^`], { cwd: root, timeout: GIT_TIMEOUT });
  if (!before.launched) throw gitUnread(before.error);
  return readCommitEntries(root, before.exitCode === 0 ? before.stdout.trim() : undefined);
}

/** What is staged of each file, where that is neither what was last committed nor what the folder has. */
async function stagedOthers(
  projectDir: string, root: string, head: string | undefined, paths: readonly string[], handed: Entries, committed: Entries, index: Entries,
): Promise<Map<string, string>> {
  const announced = new Set((await listDirtyEntries(projectDir)).filter((entry) => entry.index === INTENT_TO_ADD).map(({ path }) => path));
  const others = new Map<string, string>();
  for (const path of paths) {
    const staged = index.get(path);
    if (staged === committed.get(path) || staged === handed.get(path) || (staged !== undefined && announced.has(path))) continue;
    others.set(path, staged ?? TAKEN_OUT);
  }
  // Where n-dx ended between a commit and the index, the newest commit has the file and the index what the commit before had.
  // A file the index doesn't have can also have been taken out by the person, so that one is asked about.
  const behind = [...others].filter(([path, staged]) => staged !== TAKEN_OUT && handed.get(path) === committed.get(path));
  if (behind.length > 0 && head) {
    const before = await entriesBefore(root, head);
    for (const [path, staged] of behind) if (before.get(path) === staged) others.delete(path);
  }
  return others;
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
 * What the person stages or commits meanwhile stays as they have it.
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
      const refuseLocked = async (): Promise<void> => {
        const lock = `${scratch.realIndex}.lock`;
        if (!await isIndexLocked(lock)) return;
        throw refuse(
          "git-busy", "Another program is using git in this folder, or left its lock there when it ended.", [], undefined,
          `Let it finish, then try again. If none is running, delete ${lock}.`,
        );
      };
      await refuseLocked();
      const head = getCurrentHead(projectDir);
      const [committed, index] = [await readCommitEntries(root, head), await entriesIn(root)];
      const odd = inTheWay(paths, new Map([...committed, ...index]));
      if (odd.length > 0) throw refuse("in-the-way", "Git has a folder where these files are, or a file where their folder is.", odd);
      await handOver(root, head, paths, committed, scratch);
      const handed = await entriesIn(root, scratch.env);
      const others = await stagedOthers(projectDir, root, head, paths, handed, committed, index);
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
        const takenOut = unasked.map(({ path }) => path).filter((path) => others.get(path) === TAKEN_OUT);
        // With some of those, another staged version is asked about after them.
        const asked = takenOut.length > 0 ? takenOut : [...others.keys()];
        for (const version of now) if (asked.includes(version.path)) version.staged = others.get(version.path)!;
        if (takenOut.length > 0) {
          throw refuse(
            "taken-out", "These files are marked in git to be taken out of the project, which is often done with files that hold passwords.",
            takenOut, undefined, "Saving them puts them back in.",
          );
        }
        throw refuse("staged-other", "Git has another version of these files staged.", unasked.map(({ path }) => path));
      }

      const saving = paths.filter((path) => handed.get(path) !== committed.get(path));
      // Once: what the person does to their index after that is theirs.
      let isNoted = false;
      const note = async (): Promise<void> => {
        if (!isNoted) await noteSaved({ root, paths, handed, index, noHooks: scratch.noHooks });
        isNoted = true;
      };
      let made: string | null = null;
      if (saving.length > 0) {
        await refuseWithoutName(root, refuse);
        made = await commit({ projectDir, root, saving, head, handed, index, scratch, now, changedSince, refuse, refuseLocked, note });
      }
      try {
        await note();
      } catch (err) {
        // What is staged is only behind the commit now, so the next try may replace it without asking.
        for (const version of now) {
          const staged = index.get(version.path);
          if (staged !== handed.get(version.path)) version.staged = staged ?? TAKEN_OUT;
        }
        throw refuse(
          "not-noted", "The files are saved, but git's list of what is staged could not be written.", paths, err,
          "Run `git status` to see how it stands.",
        );
      }
      return { commit: made, files: paths };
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
  /** Refuses while another program has the person's index. */
  refuseLocked(): Promise<void>;
  /** Writes what was saved to the person's index. */
  note(): Promise<void>;
}

/** Makes the commit, and answers its id. */
async function commit(
  { projectDir, root, saving, head, handed, index, scratch, now, changedSince, refuse, refuseLocked, note }: Saving,
): Promise<string> {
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
  const refuseMeanwhile = (about: readonly string[], cause?: unknown): FilesNotSaved =>
    refuse("changed-meanwhile", "Something else was saved or staged in this project meanwhile.", about, cause, "Try again.");
  let hasLooked = false;
  const beforeCommit = async (indexFile: string): Promise<void> => {
    hasLooked = true;
    await refuseChanged();
    await lookAtSave({ root, indexFile, handed, index, saving, refuse });
    // A hook can have left a lock. And who has it now can commit before they let go of it, so what follows comes after the wait.
    await refuseLocked();
    const staged = await entriesIn(root);
    const meanwhile = now.map(({ path }) => path).filter((path) => staged.get(path) !== index.get(path));
    if (getCurrentHead(projectDir) !== head || meanwhile.length > 0) throw refuseMeanwhile(meanwhile);
  };
  // Kept once it was seen: HEAD can lead elsewhere by the time git ends.
  let seen: string | undefined;
  const made = async (): Promise<string | undefined> => seen ??= await commitMadeOn(root, head, saving, handed);
  const afterCommit = async (): Promise<void> => {
    await made();
    await note();
  };
  try {
    await execGitMutation(
      projectDir, [...ONLY_FROM_SETTINGS, "commit", "-q", "--cleanup=whitespace", "-F", "-"], COMMIT_TIMEOUT, withoutNames(scratch.env),
      { beforeCommit, afterCommit, input: messageFor(saving), maxBuffer: COMMIT_OUTPUT },
    );
  } catch (err) {
    // Git can be ended, or report an error, after it made the commit.
    const there = await made();
    if (there) return there;
    if (err instanceof SavePointRefused) throw err;
    await refuseChanged(err);
    // Somebody else's commit came first, and git makes none on top of what it did not start from.
    if (getCurrentHead(projectDir) !== head) throw refuseMeanwhile([], err);
    const hook = await refusingHook(projectDir, err, hasLooked);
    if (hook) {
      const check = hook === "hook-words" ? "check of a commit's words" : "own check";
      throw refuse(hook, `The project's ${check} refused it: ${reasonOf(err)}.`, saving, err);
    }
    const { code, message, advice } = asRefusal(err);
    throw refuse(code, message, saving, err, advice);
  }
  const there = await made();
  if (there) return there;
  throw refuse("changed-meanwhile", "The commit was made, and something took it out again.", [], undefined, "Try again.");
}

/** Git does not say whether a hook refused or it failed itself. Here it is a hook when one ran last and git names nothing of its own. */
async function refusingHook(projectDir: string, err: unknown, hasLooked: boolean): Promise<"hook-refused" | "hook-words" | undefined> {
  if (err instanceof CommitNotLookedAtError || (err as { signal?: unknown }).signal) return undefined;
  if (!hasLooked) return await hasHook(projectDir, "pre-commit") ? "hook-refused" : undefined;
  if (/failed to (?:sign|write)|\.lock'|cannot lock ref/.test(reasonOf(err))) return undefined;
  return await hasHook(projectDir, "prepare-commit-msg", "commit-msg") ? "hook-words" : undefined;
}

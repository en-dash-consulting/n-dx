/**
 * The look at a commit of n-dx's own, in a `--keep-unsaved` run, before git
 * makes it. A hook can stage anything, and a commit that held a person's file
 * for a moment stays in git's local history. So what the index holds after the
 * hooks is compared with what n-dx handed to git, and what was the person's
 * alone is put back to that. What n-dx hands to git is looked at first: the
 * agent can have made or staged a copy itself, and then there is no commit.
 *
 * Only the index counts, never the file on disk: git makes the commit from it.
 *
 * @module hench/process/unsaved-commit-look
 */

import { realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { CommitNotLookedAtError, hasPreCommitHook } from "../guard/git-hooks.js";
import type { UnsavedFile } from "../schema/index.js";
import { info } from "../types/output.js";
import { getCurrentHead } from "./exec.js";
import { execCheckedGit, execGitMutation, type CheckedGitOptions } from "./git-mutation.js";
import { objectOfText, objectsOfFile } from "./ignored-contents.js";
import { heldByIndexOnly } from "./index-only.js";
import { readKnownTree } from "./known-tree.js";
import { realIndexPath, withScratchIndex } from "./scratch-index.js";
import { LIST_BUFFER, readCommitEntries, readIndexEntries, recordedPaths } from "./unsaved-files.js";
import { objectsWhenCommitted, readObjectFormat } from "./unsaved-history.js";
import { readIgnoredNow, wasIgnored, type IgnoredContents } from "./unsaved-ignored.js";
import { formatNotHanded, formatNotLookedAt, formatNotStaged, formatOnlyStaged, formatTakenOut, sameAs } from "./unsaved-messages.js";
import { ignoredOriginals, sayUnchecked } from "./unsaved-originals.js";
import { draftOf, keepUnsavedStart } from "./unsaved-start.js";

const GIT_TIMEOUT = 30_000;
const SUBMODULE = "160000 ";

/** What a commit is made from: the index `env` names, or HEAD and these pathspecs as they are in the folder. */
export type Handed = { env: NodeJS.ProcessEnv } | { paths: readonly string[] };
/** Called right before the commit; what it gives back goes to git with it. */
export type HandOver = (handed: Handed) => Promise<CheckedGitOptions>;

/** Mode and object of each path in an index. */
type Entries = ReadonlyMap<string, string>;

const objectIn = (entry: string): string => entry.split(" ")[1]!;

/** n-dx does not make the commit, and this says why. */
class CommitRefusedError extends Error {
  override readonly name = "CommitRefusedError";
}

const entriesIn = async (root: string, env: NodeJS.ProcessEnv): Promise<Entries> =>
  new Map([...await readIndexEntries(root, env)].map(([path, { index }]) => [path, index]));

/** What `git commit -- <paths>` makes its commit from, which git keeps to itself until its hooks run. */
async function entriesOfPaths(projectDir: string, root: string, paths: readonly string[]): Promise<Entries> {
  const head = getCurrentHead(projectDir);
  const listed = await execCheckedGit(
    projectDir, ["ls-files", "-z", "--full-name", ...(head ? ["--with-tree=HEAD"] : []), "--", ...paths],
    GIT_TIMEOUT, undefined, { maxBuffer: LIST_BUFFER },
  );
  return withScratchIndex(projectDir, async ({ env, noHooks }) => {
    await execGitMutation(root, ["read-tree", head ?? "--empty"], GIT_TIMEOUT, env, { hooksPath: noHooks });
    await execGitMutation(root, ["update-index", "-z", "--add", "--remove", "--replace", "--stdin"], GIT_TIMEOUT, env, {
      hooksPath: noHooks, input: listed.stdout,
    });
    return entriesIn(root, env);
  });
}

/** Set entries of an index; an undefined one goes out of it. */
async function setEntries(projectDir: string, entries: ReadonlyMap<string, string | undefined>, env?: NodeJS.ProcessEnv): Promise<void> {
  if (entries.size === 0) return;
  const { root } = await readKnownTree(projectDir);
  const none = "0".repeat(await readObjectFormat(root) === "sha256" ? 64 : 40);
  const input = [...entries].map(([path, entry]) => `${entry ?? `0 ${none}`}\t${path}\0`).join("");
  await withScratchIndex(projectDir, ({ noHooks }) =>
    execGitMutation(root, ["update-index", "-z", "--index-info"], GIT_TIMEOUT, env, { hooksPath: noHooks, input }));
}

/** One for each commit. */
export class CommitLook {
  /** What hooks staged that is in no file: no commit takes it, and it stays staged. */
  private readonly kept = new Map<string, string>();
  /** What ignored files held right before the hooks ran. For this commit alone: the build writes there as well. */
  private beforeHooks: IgnoredContents | undefined;

  /**
   * @param own Planning files n-dx means to commit. They were unsaved as well, so
   *   one that holds the same as another unsaved file is no copy of it.
   */
  constructor(
    private readonly projectDir: string,
    private readonly recorded: ReadonlyArray<Pick<UnsavedFile, "path"> & Partial<UnsavedFile>>,
    private readonly own: readonly string[] = [],
  ) {}

  /** Look at what git gets, remember it, and have the commit looked at again when a hook can change that. */
  readonly handOver: HandOver = async (what) => {
    const { root } = await this.orRefuse(() => readKnownTree(this.projectDir));
    const handed = await this.orRefuse(() =>
      "paths" in what ? entriesOfPaths(this.projectDir, root, what.paths) : entriesIn(root, what.env));
    const theirs = await this.orRefuse(() => this.theirsAmong(root, handed));
    // A failed commit like any other: whether the build fails for it is for its own check of the folder to say.
    if (theirs.length > 0) throw new Error(formatNotHanded(theirs));
    if (!await hasPreCommitHook(this.projectDir)) return {};
    await this.orRefuse(() => this.readBeforeHooks(handed));
    return { beforeCommit: (indexFile) => this.orRefuse(() => this.look(root, handed, resolve(root, indexFile))) };
  };

  /** Run `work`; when it fails there is no commit, and the run is told why. */
  private async orRefuse<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      throw this.refusal(err);
    }
  }

  private refusal(err: unknown): CommitRefusedError {
    const cause = (err as Error).cause instanceof Error ? (err as Error).cause as Error : err as Error;
    const refusal = err instanceof CommitRefusedError ? err : new CommitRefusedError(formatNotLookedAt(cause.message), { cause: err });
    const start = keepUnsavedStart(this.projectDir);
    if (start) start.refusedCommit = refusal.message;
    return refusal;
  }

  /** What to throw for a commit that failed with `err`: a refusal as well when the look never ran or got no answer. */
  failureOf(err: unknown): unknown {
    return err instanceof CommitNotLookedAtError ? this.refusal(err) : err;
  }

  private async readBeforeHooks(handed: Entries): Promise<void> {
    const ignored = keepUnsavedStart(this.projectDir)?.ignored;
    if (!ignored) return;
    this.beforeHooks = await readIgnoredNow(this.projectDir, ignored, new Set([...handed.values()].map(objectIn)));
    sayUnchecked(this.projectDir);
  }

  /** The ignored file each object holds the content of, as it was at the start or right before the hooks. */
  private async ignoredOriginals(objects: readonly string[]): Promise<Map<string, string>> {
    const contents = this.beforeHooks;
    const later = contents ? await ignoredOriginals(this.projectDir, objects, { contents }) : [];
    return new Map([...later, ...await ignoredOriginals(this.projectDir, objects)]);
  }

  /** Whether a path itself was unsaved or ignored when the build started. */
  private namedPaths(): (path: string) => boolean {
    const ignored = keepUnsavedStart(this.projectDir)?.ignored;
    const isTheirs = recordedPaths(this.recorded);
    return (path) => isTheirs(path) || (ignored !== undefined && wasIgnored(ignored, path));
  }

  /** What a commit made from `handed` would add that was the person's alone. */
  private async theirsAmong(root: string, handed: Entries): Promise<string[]> {
    const isNamed = this.namedPaths();
    const committed = await readCommitEntries(root, getCurrentHead(root));
    const names: string[] = [];
    const changed = [...handed].filter(([path, entry]) => entry !== committed.get(path));
    const fromIgnored = await this.ignoredOriginals(changed.map(([, entry]) => objectIn(entry)));
    for (const [path, entry] of changed) {
      const object = objectIn(entry);
      const original = fromIgnored.get(object) ?? (this.own.includes(path) ? undefined : await draftOf(this.projectDir, object));
      if (isNamed(path)) names.push(path);
      else if (original !== undefined) names.push(sameAs(path, original));
    }
    return names;
  }

  private async look(root: string, handed: Entries, indexFile: string): Promise<void> {
    const env = { ...process.env, GIT_INDEX_FILE: indexFile };
    const now = await entriesIn(root, env);
    const isTheirs = recordedPaths(this.recorded);
    const isNamed = this.namedPaths();
    /** Paths to put back, each with the person's file whose content it has. */
    const swept = new Map<string, string | undefined>();
    const changed = [...new Set([...now.keys(), ...handed.keys()])].filter((path) => now.get(path) !== handed.get(path));
    const fromIgnored = await this.ignoredOriginals(changed.flatMap((path) => now.has(path) ? [objectIn(now.get(path)!)] : []));
    for (const path of changed) {
      const entry = now.get(path);
      const original = entry === undefined
        ? undefined : fromIgnored.get(objectIn(entry)) ?? await draftOf(this.projectDir, objectIn(entry));
      if (isNamed(path) || original !== undefined) swept.set(path, original);
    }
    if (swept.size === 0) return;
    await this.refuseLost(root, now, swept, indexFile);
    await setEntries(this.projectDir, new Map([...swept.keys()].map((path) => [path, handed.get(path)])), env);

    const copies = [...swept].filter(([path]) => !isNamed(path));
    const names = (wasHanded: boolean): string[] =>
      copies.filter(([path]) => handed.has(path) === wasHanded).map(([path, original]) => sameAs(path, original!));
    const unsaved = [...swept.keys()].filter(isTheirs).length;
    info(formatTakenOut({ unsaved, ignored: swept.size - unsaved - copies.length, copies: names(false), putBack: names(true) }));
  }

  /** Throw when one of `swept` is in no file: taken out of this index it would be lost. */
  private async refuseLost(
    root: string, now: Entries, swept: ReadonlyMap<string, string | undefined>, indexFile: string,
  ): Promise<void> {
    const entries = [...swept.keys()].flatMap((path) => {
      const index = now.get(path);
      return index && !index.startsWith(SUBMODULE) ? [{ path, staged: true, unstaged: true, index }] : [];
    });
    const only = await heldByIndexOnly(root, entries);
    if (only.size === 0) return;
    // A commit that has an index of its own leaves what the person staged in the real one.
    const isReal = realpathSync(indexFile) === realpathSync(await realIndexPath(this.projectDir));
    const staged: Entries = isReal ? new Map() : await entriesIn(root, process.env);
    for (const { path, index } of entries.filter((entry) => only.has(entry.path))) {
      const original = swept.get(path);
      const object = objectIn(index);
      const theirs = original === undefined ? undefined : staged.get(original);
      if (theirs !== undefined && objectIn(theirs) === object) continue;
      if (!await this.isStillIn(root, original, object)) this.kept.set(path, index);
    }
    if (this.kept.size === 0) return;
    throw new CommitRefusedError(formatOnlyStaged([...this.kept.keys()].map((path) => {
      const original = swept.get(path);
      return original === undefined || original === path ? path : sameAs(path, original);
    })));
  }

  /** Whether the person's file `original`, or the one it leads to, still holds `object`, in any form git has for it. */
  private async isStillIn(root: string, original: string | undefined, object: string): Promise<boolean> {
    if (original === undefined) return false;
    const format = await readObjectFormat(root);
    const absPath = join(root, original);
    if (await objectOfText(absPath, format) === object) return true;
    const asCommitted = await objectsWhenCommitted(root, [original], format).then((found) => [...found.keys()], () => []);
    const inFile = [...await objectsOfFile(absPath, format) ?? [], ...asCommitted];
    const read = [keepUnsavedStart(this.projectDir)?.ignored, this.beforeHooks];
    const isForm = (one: string): boolean =>
      read.some((contents) => contents?.held.get(object) === original && contents.held.get(one) === original);
    return inFile.some((one) => one === object || isForm(one));
  }

  /**
   * After the commit was refused: stage what is nowhere else, when git had an
   * index of its own for the commit. Not over a version somebody staged that is
   * nowhere else either; git's own name for the hook's is said then.
   */
  async keepStaged(): Promise<void> {
    if (this.kept.size === 0) return;
    try {
      const { root } = await readKnownTree(this.projectDir);
      const staged = await entriesIn(root, process.env);
      const others = [...this.kept].flatMap(([path, entry]) => {
        const index = staged.get(path);
        return index && index !== entry ? [{ path, staged: true, unstaged: true, index }] : [];
      });
      const taken = await heldByIndexOnly(root, others);
      await setEntries(this.projectDir, new Map([...this.kept].filter(([path]) => !taken.has(path))));
      this.sayNotStaged([...taken]);
    } catch (err) {
      info(`⚠ Git's index could not be written: ${(err as Error).message}`);
      this.sayNotStaged([...this.kept.keys()]);
    }
  }

  private sayNotStaged(paths: readonly string[]): void {
    if (paths.length > 0) info(formatNotStaged(paths.map((path) => `${path}: ${objectIn(this.kept.get(path)!)}`)));
  }
}

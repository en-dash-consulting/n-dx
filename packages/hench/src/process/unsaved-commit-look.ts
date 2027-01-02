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
import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { CommitNotLookedAtError, hasPreCommitHook } from "../guard/git-hooks.js";
import type { UnsavedFile } from "../schema/index.js";
import { info } from "../types/output.js";
import { getCurrentHead } from "./exec.js";
import { execCheckedGit, execGitMutation, type CheckedGitOptions } from "./git-mutation.js";
import { objectOfText, objectsOfFile, readableFiles } from "./ignored-contents.js";
import { heldByIndexOnly } from "./index-only.js";
import { readKnownTree } from "./known-tree.js";
import { realIndexPath, withScratchIndex } from "./scratch-index.js";
import {
  INTENT_TO_ADD, LIST_BUFFER, listDirtyEntries, readCommitEntries, readIndexEntries, recordedPaths,
} from "./unsaved-files.js";
import { objectsByPath, readObjectFormat } from "./unsaved-history.js";
import { readIgnoredNow, wasIgnored, type IgnoredContents } from "./unsaved-ignored.js";
import { formatHookVersions, formatNotHanded, formatNotLookedAt, formatOnlyStaged, formatTakenOut, sameAs } from "./unsaved-messages.js";
import { draftOriginals, ignoredOriginals, sayUnchecked } from "./unsaved-originals.js";
import { keepUnsavedStart } from "./unsaved-start.js";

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
  /** What hooks staged that is in no file, and how each is named: no commit takes it. */
  private readonly kept = new Map<string, { entry: string; name: string }>();
  /** The refusal for {@link kept}, once it is known what stays staged. */
  private refused: CommitRefusedError | undefined;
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

  /**
   * What to throw for a commit that failed with `err`, after {@link keepStaged}:
   * a refusal as well when the look never ran or got no answer.
   */
  failureOf(err: unknown): unknown {
    if (err instanceof CommitRefusedError) return this.refused ?? err;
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
    // A path known by its name needs no search for an original.
    const unknown = changed.filter(([path]) => !isNamed(path));
    const fromIgnored = await this.ignoredOriginals(unknown.map(([, entry]) => objectIn(entry)));
    const fromDrafts = await draftOriginals(
      this.projectDir, unknown.filter(([path]) => !this.own.includes(path)).map(([, entry]) => objectIn(entry)),
    );
    for (const [path, entry] of changed) {
      const object = objectIn(entry);
      const original = fromIgnored.get(object) ?? (this.own.includes(path) ? undefined : fromDrafts.get(object));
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
    const changed = [...new Set([...now.keys(), ...handed.keys()])].filter((path) => now.get(path) !== handed.get(path));
    // A path known by its name needs no search for an original.
    const unknown = changed.filter((path) => now.has(path) && !isNamed(path));
    const originals = await this.originals(unknown.map((path) => objectIn(now.get(path)!)));
    const copies = unknown.flatMap((path) => {
      const original = originals.get(objectIn(now.get(path)!));
      return original === undefined ? [] : [{ path, original }];
    });
    const swept = [...changed.filter(isNamed), ...copies.map(({ path }) => path)];
    if (swept.length === 0) return;
    await this.refuseLost(root, now, swept, indexFile);
    await setEntries(this.projectDir, new Map(swept.map((path) => [path, handed.get(path)])), env);

    const names = (wasHanded: boolean): string[] =>
      copies.filter(({ path }) => handed.has(path) === wasHanded).map(({ path, original }) => sameAs(path, original));
    const unsaved = swept.filter(isTheirs).length;
    info(formatTakenOut({ unsaved, ignored: swept.length - unsaved - copies.length, copies: names(false), putBack: names(true) }));
  }

  /** The ignored or unsaved file each object holds the content of. */
  private async originals(objects: readonly string[]): Promise<Map<string, string>> {
    return new Map([...await draftOriginals(this.projectDir, objects), ...await this.ignoredOriginals(objects)]);
  }

  /** Throw when one of `swept` is in no file: taken out of this index it would be lost. */
  private async refuseLost(root: string, now: Entries, swept: readonly string[], indexFile: string): Promise<void> {
    const entries = swept.flatMap((path) => {
      const index = now.get(path);
      return index && !index.startsWith(SUBMODULE) ? [{ path, staged: true, unstaged: true, index }] : [];
    });
    const only = await heldByIndexOnly(root, entries);
    if (only.size === 0) return;
    // A commit that has an index of its own leaves what the person staged in the real one.
    const isReal = realpathSync(indexFile) === realpathSync(await realIndexPath(this.projectDir));
    const staged = new Set(isReal ? [] : [...(await entriesIn(root, process.env)).values()].map(objectIn));
    const unstaged = entries.filter(({ path, index }) => only.has(path) && !staged.has(objectIn(index)));
    const originals = await this.originals(unstaged.map(({ index }) => objectIn(index)));
    const held = await this.stillHeld(root, originals);
    for (const { path, index } of unstaged) {
      const original = originals.get(objectIn(index));
      const name = original === undefined || original === path ? path : sameAs(path, original);
      if (!held.has(objectIn(index))) this.kept.set(path, { entry: index, name });
    }
    if (this.kept.size === 0) return;
    // What stays staged is only known once git has ended: until then it has the index.
    throw new CommitRefusedError(formatOnlyStaged([...this.kept.values()].map(({ name }) => name)));
  }

  /**
   * Those of the objects that the person's file, or the one it leads to, still holds, as it is, with other line ends
   * or once git commits it, or that another unsaved or ignored file of theirs holds.
   */
  private async stillHeld(root: string, originals: ReadonlyMap<string, string>): Promise<Set<string>> {
    const held = new Set<string>();
    if (originals.size === 0) return held;
    const format = await readObjectFormat(root);
    const readNow = async (paths: Iterable<string>): Promise<Map<string, readonly string[]>> => {
      const files = await readableFiles(root, [...new Set(paths)], stat);
      const asCommitted = await objectsByPath(root, files, format).catch(() => new Map<string, string[]>());
      const inFile = new Map<string, readonly string[]>();
      for (const path of files) inFile.set(path, [...await objectsOfFile(join(root, path), format) ?? [], ...asCommitted.get(path) ?? []]);
      return inFile;
    };
    const inFile = await readNow(originals.values());
    const read = [keepUnsavedStart(this.projectDir)?.ignored, this.beforeHooks];
    for (const [object, original] of originals) {
      const isForm = (one: string): boolean =>
        read.some((contents) => contents?.held.get(object) === original && contents.sameButLineEnds.get(object)!.includes(one));
      const isHeld = inFile.get(original)?.some((one) => one === object || isForm(one))
        || await objectOfText(join(root, original), format) === object;
      if (isHeld) held.add(object);
    }
    const missing = [...originals].filter(([object]) => !held.has(object));
    if (missing.length === 0) return held;
    // An original is only one of the files that held the same.
    const changed = new Set(missing.map(([, original]) => original));
    const others = new Set(this.recorded.map(({ path }) => path));
    for (const contents of read) {
      for (const paths of contents?.holders.values() ?? []) {
        if (paths.some((path) => changed.has(path))) for (const path of paths) others.add(path);
      }
    }
    const inOthers = new Set<string | undefined>([...(await readNow(others)).values()].flat());
    for (const path of others) inOthers.add(await objectOfText(join(root, path), format));
    for (const [object] of missing) if (inOthers.has(object)) held.add(object);
    return held;
  }

  /**
   * After the commit was refused: stage what is in no file, when git had an
   * index of its own for the commit. Only where nothing else is staged: what
   * the person staged stays, and git's own name for the hook's is said then.
   */
  async keepStaged(): Promise<void> {
    if (this.kept.size === 0) return;
    const left = new Set<string>();
    try {
      const staged = new Map((await listDirtyEntries(this.projectDir))
        .filter((entry) => entry.staged || entry.index === INTENT_TO_ADD).map(({ path, index }) => [path, index]));
      // Git can't hold a file and another one below its path: staging one drops the other.
      const isTaken = (path: string): boolean => staged.has(path)
        || [...staged.keys()].some((other) => other.startsWith(`${path}/`) || path.startsWith(`${other}/`));
      const free = [...this.kept].filter(([path]) => !isTaken(path));
      for (const [path, { entry }] of this.kept) if (staged.get(path) === entry) left.add(path);
      await setEntries(this.projectDir, new Map(free.map(([path, { entry }]) => [path, entry])));
      for (const [path] of free) left.add(path);
    } catch (err) {
      info(`⚠ Git's index could not be written: ${(err as Error).message}`);
    }
    const named = (isLeft: boolean) => [...this.kept].filter(([path]) => left.has(path) === isLeft)
      .map(([path, { entry, name }]) => ({ path, name, object: objectIn(entry) }));
    const unstaged = keepUnsavedStart(this.projectDir)?.hookVersions;
    for (const { path, object } of named(true)) unstaged?.delete(`${object} ${path}`);
    for (const { path, object } of named(false)) unstaged?.set(`${object} ${path}`, { path, object });
    this.refused = this.refusal(new CommitRefusedError(formatHookVersions(named(true), named(false))));
  }
}

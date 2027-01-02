/**
 * The start and the end of a `--keep-unsaved` invocation: what is recorded and
 * copied before anything is written, whether the run may start, and when the
 * copy goes away again.
 *
 * The rule it keeps: a person's file is byte for byte as it was, or the run
 * stops and names it; when n-dx cannot be sure, it does not start.
 *
 * @module hench/agent/lifecycle/keep-unsaved-start
 */

import { randomUUID } from "node:crypto";
import type { UnsavedFile } from "../../schema/index.js";
import { matchesProjectPath, splitPlanningPaths } from "../../store/artifacts.js";
import { busyIndex } from "../../process/busy-index.js";
import { cleaningUp } from "../../process/careful-stop.js";
import { isPidAlive } from "../../process/run-liveness.js";
import { clearScratchLeftovers } from "../../process/scratch-index.js";
import { readKnownPrefix, readKnownTree } from "../../process/known-tree.js";
import {
  changedCopiedFiles, clearUnfinishedCopies, copyRefusal, createCopy, dropFromCopy, hasRoomFor, isOfWorktree, readCopies, removeCopy,
  UnsavedCopyError, worktreeOf,
  type CopiedFile, type CopyList,
} from "../../process/unsaved-copy.js";
import { getCurrentHead } from "../../process/exec.js";
import { readStash, stashedSinceStart, unstageOwnWork } from "../../process/unsaved-commits.js";
import {
  asUnsavedFile, recordUnsavedEntries, UnsavedFilesUncheckedError, UnsavedFilesUnreadableError, unsavedRepositories, type RecordedEntry,
} from "../../process/unsaved-files.js";
import { leaveOutIgnored, readIgnored } from "../../process/unsaved-ignored.js";
import { formatIgnoredFilesRefusal, formatUnsavedFilesTouched, withPutBackHint } from "../../process/unsaved-messages.js";
import { putModesBack } from "../../process/unsaved-modes.js";
import { sayUnchecked } from "../../process/unsaved-originals.js";
import { putIndexEntries } from "../../process/unsaved-put-back.js";
import { readDrafts, type Drafts } from "../../process/unsaved-drafts.js";
import { committedUnsavedFiles, readHistory, type HistoryAt } from "../../process/unsaved-history.js";
import { clearKeepUnsavedStart, keepUnsavedStart, setKeepUnsavedStart, type KeepUnsavedStart } from "../../process/unsaved-start.js";
import { info, warn } from "../../types/output.js";
import { committedIgnoredFiles } from "./keep-unsaved-checks.js";
import { listAllDirtyPaths, PRD_COMMIT_PATHS, withoutNeverCommitted } from "./uncommitted-work-gate.js";

/** `unsaved-no-room`: the disk has no room for the copy. */
export type KeepUnsavedRefusalCode = "unsaved-unreadable" | "unsaved-repository" | "unsaved-no-git" | "unsaved-no-room";

/** Why a `--keep-unsaved` run does not start. The folder is as the person left it. */
export class KeepUnsavedRefusal extends Error {
  /** The files or folders it is about; empty when git or the copy as a whole failed. */
  readonly files: readonly string[];
  readonly code: KeepUnsavedRefusalCode;

  constructor(message: string, about: { files?: readonly string[]; code?: KeepUnsavedRefusalCode; cause?: unknown } = {}) {
    super(message, { cause: about.cause });
    this.name = "KeepUnsavedRefusal";
    this.files = about.files ?? [];
    this.code = about.code ?? "unsaved-unreadable";
  }
}

const NOTHING_CHANGED = "Nothing was changed.";

const named = (paths: readonly string[]): string => paths.map((path) => `  ${path}`).join("\n");

/** The refusal for unsaved folders that are repositories of their own, which no copy here could hold whole. */
async function refuseRepositories(projectDir: string, recorded: readonly UnsavedFile[]): Promise<void> {
  const folders = await unsavedRepositories(projectDir, recorded);
  if (folders.length === 0) return;
  throw new KeepUnsavedRefusal(
    "The build did not start, because these unsaved folders are git repositories of their own, " +
      `and n-dx could not be sure to keep everything in them:\n${named(folders)}\n${NOTHING_CHANGED} ` +
      "If git tracks the folder, commit what changed in it. If not, move it out of the project.",
    { files: folders, code: "unsaved-repository" },
  );
}

/** The same whether the room was compared before the copy or ran out during it. What the system says then holds full paths. */
function noRoom(cause?: unknown): KeepUnsavedRefusal {
  return new KeepUnsavedRefusal(
    `The build did not start, because this computer has no room for a copy of the unsaved files.\n${NOTHING_CHANGED}`,
    { code: "unsaved-no-room", cause },
  );
}

const DISK_FULL: ReadonlySet<unknown> = new Set(["ENOSPC", "EDQUOT"]);

/** Every unsaved file as it is now. Refuses a folder whose files no copy could keep. */
async function recordOrRefuse(projectDir: string): Promise<RecordedEntry[]> {
  const entries = await recordUnsavedEntries(projectDir);
  const { root, inRepository } = await readKnownTree(projectDir);
  // Without git nothing says which files are unsaved, and the copy has no place.
  if (!inRepository) {
    throw new KeepUnsavedRefusal(
      "The build did not start, because this folder is not in a git repository, " +
        `and without one n-dx cannot keep your files as they are.\n${NOTHING_CHANGED} ` +
        "Create a git repository in this folder, then start the build again.",
      { code: "unsaved-no-git" },
    );
  }
  const recorded = await leaveOutIgnored(root, entries);
  await refuseRepositories(projectDir, recorded);
  return recorded;
}

/** Turn a failed reading or copying into the words of a refusal; undefined for any other error. */
function asRefusal(err: unknown): KeepUnsavedRefusal | undefined {
  if (err instanceof KeepUnsavedRefusal) return err;
  if (err instanceof UnsavedFilesUnreadableError) {
    return new KeepUnsavedRefusal(
      `The build did not start, because n-dx could not read these files and could not keep a copy of them:\n` +
        `${named(err.paths)}\n${NOTHING_CHANGED}`,
      { files: err.paths, cause: err },
    );
  }
  if (err instanceof UnsavedFilesUncheckedError) {
    return new KeepUnsavedRefusal(
      `The build did not start, because git could not say which files are unsaved in this folder: ` +
        `${(err.cause as Error | undefined)?.message ?? "no answer"}\n${NOTHING_CHANGED}`,
      { cause: err },
    );
  }
  if (err instanceof UnsavedCopyError) {
    if (DISK_FULL.has((err.cause as NodeJS.ErrnoException | undefined)?.code)) return noRoom(err);
    const files = err.paths.length > 0 ? `:\n${named(err.paths)}\n` : ". ";
    return new KeepUnsavedRefusal(
      `The build did not start, because n-dx could not keep a copy of the unsaved files${files}` +
        `The reason: ${err.message}\n${NOTHING_CHANGED}`,
      { files: err.paths, cause: err },
    );
  }
  return undefined;
}

/**
 * Whether the run could start, for `--resolve`: reads what the start reads and
 * writes nothing. Gives back the refusal, or undefined.
 */
export async function keepUnsavedRefusal(
  projectDir: string, room?: (dir: string) => Promise<number>,
): Promise<KeepUnsavedRefusal | undefined> {
  try {
    const recorded = await recordOrRefuse(projectDir);
    if (recorded.length === 0) return undefined;
    const reason = await copyRefusal(projectDir);
    if (reason !== undefined) return asRefusal(new UnsavedCopyError([], new Error(reason)));
    // Of one that git ignores now there is no copy.
    return await hasRoomFor(projectDir, recorded.filter(({ ignored }) => !ignored), room) ? undefined : noRoom();
  } catch (err) {
    const refusal = asRefusal(err);
    if (!refusal) throw err;
    return refusal;
  }
}

/** Say which older copies of this folder are still there. They are never touched here. */
async function tellOlderCopies(projectDir: string): Promise<void> {
  const here = await worktreeOf(projectDir);
  // One whose process lives belongs to a build that is running beside this one.
  const older = (await readCopies(projectDir))
    .filter((copy) => isOfWorktree(copy, here) && (copy.pid === process.pid || !isPidAlive(copy.pid)));
  if (older.length === 0) return;
  const count = older.reduce((sum, copy) => sum + copy.files.length, 0);
  info(`n-dx still has a copy of ${count} file(s) as they were before an earlier build, on this computer.`);
  if (process.stdout.isTTY) info("To see what is in it: ndx hench unsaved list");
}

/** The files a copy holds: of one git ignored it only knows that it was taken out of git. */
const pathsHeldBy = (copy: CopyList): string[] => copy.files.filter((file) => !file.ignored).map((file) => file.path);

interface Touched {
  changed: string[];
  committed: string[];
  ignored: string[];
}

/** What the invocation is held to, and the steps around it. */
export interface KeepUnsavedInvocation {
  /** The files that were unsaved, the plan's own left out: those are committed first. */
  unsavedBefore: UnsavedFile[];
  /**
   * After the commit of `--reset-deferred` went through. Throws like
   * {@link checkBeforeRun}. The plan's files are left out: the reset writes them.
   */
  checkAfterReset(): Promise<void>;
  /**
   * After the plan's files were committed, or that failed. Throws a
   * {@link KeepUnsavedRefusal} naming a file that is no longer as it was.
   */
  checkBeforeRun(planCommitted: boolean): Promise<void>;
}

/** How to end the invocation that runs in a folder, and its end once that is under way. */
const endings = new Map<string, { end: () => Promise<void>; underWay?: Promise<void> }>();

/**
 * At the very end of an invocation, whatever way it ends: the index as it was,
 * and the copy gone when every file is as it was. Nothing without the option.
 * A signal can ask for it while it is under way; that waits for the same end.
 */
export async function endKeepUnsaved(projectDir: string): Promise<void> {
  const ending = endings.get(projectDir);
  if (!ending) return;
  ending.underWay ??= cleaningUp(ending.end);
  await ending.underWay;
  if (endings.get(projectDir) === ending) endings.delete(projectDir);
}

/** Whether {@link endKeepUnsaved} has still something to do in this folder. */
export function isKeepUnsavedOpen(projectDir: string): boolean {
  return endings.has(projectDir);
}

/**
 * Record and copy the unsaved files, before the first write of the invocation.
 * Throws a {@link KeepUnsavedRefusal} when that cannot be done for all of them.
 * The caller holds the process lock from before this until after
 * {@link endKeepUnsaved}: `hench unsaved` asks for it before it touches a copy.
 */
export async function beginKeepUnsaved(projectDir: string): Promise<KeepUnsavedInvocation> {
  const runId = randomUUID();
  const head = getCurrentHead(projectDir);
  let theirs: RecordedEntry[];
  let plan: Set<string>;
  let copy: CopyList | undefined;
  let drafts: Drafts;
  let history: HistoryAt;
  let prefix: string;
  try {
    prefix = await readKnownPrefix(projectDir);
    const entries = await recordOrRefuse(projectDir);
    await clearScratchLeftovers(projectDir);
    await clearUnfinishedCopies(projectDir);
    await tellOlderCopies(projectDir);
    plan = new Set((await splitPlanningPaths(await listAllDirtyPaths(projectDir), projectDir)).planning);
    theirs = entries.filter((entry) => !plan.has(entry.path));
    // n-dx's own tools write the files no commit takes, so a copy of them would never match again.
    const copied = new Set(await withoutNeverCommitted(projectDir, entries.map((entry) => entry.path)));
    const toCopy = entries.filter((entry) => copied.has(entry.path));
    drafts = await readDrafts(projectDir, toCopy.filter((entry) => !plan.has(entry.path)));
    history = await readHistory(projectDir);
    if (toCopy.length > 0) copy = await createCopy(projectDir, runId, toCopy);
  } catch (err) {
    throw asRefusal(err) ?? err;
  }

  const unsavedBefore = theirs.map(asUnsavedFile);

  /**
   * The plan's files are the person's until a commit holds them: their index
   * entries are set back to what they were, which a rejected planning commit
   * leaves staged. Gives back those files.
   */
  const putPlanEntriesBack = async (): Promise<CopiedFile[]> => {
    if (!copy) return [];
    const files = copy.files.filter((file) => plan.has(file.path));
    const committed = new Set(await committedUnsavedFiles(projectDir, { tips: head ? [head] : [] }, files));
    const uncommitted = files.filter((file) => !committed.has(file.path));
    // In the middle of a merge the index is the person's: their next commit takes what is in it.
    if (!await busyIndex(projectDir, copy.files)) await putIndexEntries(projectDir, copy, uncommitted);
    return uncommitted;
  };

  /** What commits since the start hold of the person's. Empty while HEAD is where it was. */
  const readCommitted = async (): Promise<{ committed: string[]; ignored: string[] }> => {
    if (getCurrentHead(projectDir) === head) return { committed: [], ignored: [] };
    const before = { ...history, tips: [...head ? [head] : [], ...history.tips] };
    return {
      committed: await committedUnsavedFiles(projectDir, before, theirs, drafts.held),
      ignored: await committedIgnoredFiles(projectDir, before, theirs),
    };
  };

  /**
   * Which of `files` are not as they were, and what a commit holds: that is
   * read from the commits, so nothing in one is said not to be committed.
   */
  const readTouched = async (files: readonly CopiedFile[]): Promise<Touched> => {
    await putModesBack(projectDir, files);
    const { committed, ignored } = await readCommitted();
    const changed = (await changedCopiedFiles(projectDir, files)).filter((path) => !committed.includes(path));
    return { changed, committed, ignored };
  };
  const noteOf = async ({ changed, committed, ignored }: Touched): Promise<string> => [
    await formatUnsavedFilesTouched(projectDir, { changed, committed, stashed: await stashedSinceStart(projectDir) }),
    formatIgnoredFilesRefusal([], ignored),
  ].filter(Boolean).join("\n");

  endings.set(projectDir, { end: async () => {
    try {
      await unstageOwnWork(projectDir, [...unsavedBefore, ...await putPlanEntriesBack()]);
      const { changed, committed, ignored } = await readTouched(copy?.files ?? []);
      if (copy && copy.files.length > 0 && changed.length + committed.length === 0) await removeCopy(projectDir, runId);
      const told = keepUnsavedStart(projectDir)?.told;
      const untold = (names: string[]): string[] => names.filter((name) => !told?.has(name));
      const note = await noteOf({ changed: untold(changed), committed: untold(committed), ignored: untold(ignored) });
      if (note) warn(withPutBackHint(projectDir, note));
    } catch (err) {
      // The copy stays: nobody could say the files are as they were.
      warn(`The unsaved files could not be checked at the end, so n-dx keeps its copy of them: ${(err as Error).message}`);
    } finally {
      clearKeepUnsavedStart(projectDir);
    }
  } });

  const isPlanFile = (path: string): boolean => matchesProjectPath(path, PRD_COMMIT_PATHS, prefix);
  const start: KeepUnsavedStart = {
    runId,
    runIdTaken: false,
    copied: copy ? pathsHeldBy(copy) : [],
    ignored: await readIgnored(projectDir, isPlanFile),
    theirs: drafts.held,
    theirForms: drafts.forms,
    history,
    inHistory: new Map(),
    stash: await readStash(projectDir),
    told: new Set(),
    toldElsewhere: new Set(),
    leftStaged: new Set(),
    isPlanFile,
    stagedOver: new Map(),
    hookVersions: new Map(),
  };
  setKeepUnsavedStart(projectDir, start);
  sayUnchecked(projectDir);

  /**
   * Refuse when one of `files` is not as it was, or a commit holds one. n-dx
   * takes them out of its own commit again, but not when somebody made one after it.
   */
  const refuseTouched = async (files: readonly CopiedFile[]): Promise<void> => {
    const touched = await readTouched(files);
    const names = [...touched.changed, ...touched.committed, ...touched.ignored];
    if (names.length === 0) return;
    for (const name of names) start.told.add(name);
    throw new KeepUnsavedRefusal(`The build did not start.\n${withPutBackHint(projectDir, await noteOf(touched))}`);
  };

  return {
    unsavedBefore,
    checkAfterReset: () => refuseTouched(copy?.files.filter((file) => !plan.has(file.path)) ?? []),
    async checkBeforeRun(planCommitted) {
      // The commit holds the plan's files now, as the person's hooks left them.
      if (planCommitted && copy && plan.size > 0) {
        copy = await dropFromCopy(projectDir, copy, plan);
        start.copied = pathsHeldBy(copy);
      }
      // What n-dx staged for a commit that was rejected is no change of theirs.
      if (!planCommitted) await putPlanEntriesBack();
      await refuseTouched(copy?.files ?? []);
    },
  };
}

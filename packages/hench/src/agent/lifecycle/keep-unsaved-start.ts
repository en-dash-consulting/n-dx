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
import { matchesProjectPath, repoRelativePrefix, splitPlanningPaths } from "../../store/artifacts.js";
import { isPidAlive } from "../../process/run-liveness.js";
import { clearScratchLeftovers } from "../../process/scratch-index.js";
import { readTreeFacts } from "../../process/tree-files.js";
import {
  changedCopiedFiles, clearUnfinishedCopies, copyRefusal, createCopy, dropFromCopy, gitDirOf, hasRoomFor, readCopies, removeCopy,
  UnsavedCopyError, worktreeName,
  type CopiedFile, type CopyList,
} from "../../process/unsaved-copy.js";
import { getCurrentHead } from "../../process/exec.js";
import { readStash, stashedSinceStart, unstageOwnWork } from "../../process/unsaved-commits.js";
import {
  recordUnsavedEntries, UnsavedFilesUncheckedError, UnsavedFilesUnreadableError, unsavedRepositories, type RecordedEntry,
} from "../../process/unsaved-files.js";
import { readIgnored } from "../../process/unsaved-ignored.js";
import { formatUnsavedFilesTouched, withPutBackHint } from "../../process/unsaved-messages.js";
import { putIndexEntries } from "../../process/unsaved-put-back.js";
import { committedUnsavedFiles, objectsOfFiles, readHistory, type HistoryAt } from "../../process/unsaved-history.js";
import { clearKeepUnsavedStart, keepUnsavedStart, setKeepUnsavedStart, type KeepUnsavedStart } from "../../process/unsaved-start.js";
import { info, warn } from "../../types/output.js";
import { listAllDirtyPaths, PRD_COMMIT_PATHS, withoutNeverCommitted } from "./uncommitted-work-gate.js";

/** `unsaved-no-room`: the disk has no room for the copy. */
export type KeepUnsavedRefusalCode = "unsaved-unreadable" | "unsaved-repository" | "unsaved-no-room";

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
    const recorded = await recordUnsavedEntries(projectDir);
    if ((await readTreeFacts(projectDir)).inRepository) await refuseRepositories(projectDir, recorded);
    if (recorded.length === 0) return undefined;
    const reason = await copyRefusal(projectDir);
    if (reason !== undefined) return asRefusal(new UnsavedCopyError([], new Error(reason)));
    return await hasRoomFor(projectDir, recorded, room) ? undefined : noRoom();
  } catch (err) {
    const refusal = asRefusal(err);
    if (!refusal) throw err;
    return refusal;
  }
}

/** Say which older copies of this folder are still there. They are never touched here. */
async function tellOlderCopies(projectDir: string): Promise<void> {
  const here = worktreeName(projectDir, await gitDirOf(projectDir));
  // One whose process lives belongs to a build that is running beside this one.
  const older = (await readCopies(projectDir))
    .filter((copy) => copy.worktree === here && (copy.pid === process.pid || !isPidAlive(copy.pid)));
  if (older.length === 0) return;
  const count = older.reduce((sum, copy) => sum + copy.files.length, 0);
  info(`n-dx still has a copy of ${count} file(s) as they were before an earlier build, on this computer.`);
  if (process.stdout.isTTY) info("To see what is in it: ndx hench unsaved list");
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

/** How to end the invocation that runs in a folder. */
const endings = new Map<string, () => Promise<void>>();

/**
 * At the very end of an invocation, whatever way it ends: the index as it was,
 * and the copy gone when every file is as it was. Nothing without the option.
 */
export async function endKeepUnsaved(projectDir: string): Promise<void> {
  const end = endings.get(projectDir);
  endings.delete(projectDir);
  await end?.();
}

/**
 * Record and copy the unsaved files, before the first write of the invocation.
 * Throws a {@link KeepUnsavedRefusal} when that cannot be done for all of them.
 */
export async function beginKeepUnsaved(projectDir: string): Promise<KeepUnsavedInvocation> {
  if (!(await readTreeFacts(projectDir)).inRepository) {
    try {
      await recordUnsavedEntries(projectDir);
    } catch (err) {
      throw asRefusal(err) ?? err;
    }
    return { unsavedBefore: [], checkAfterReset: async () => {}, checkBeforeRun: async () => {} };
  }

  const runId = randomUUID();
  const head = getCurrentHead(projectDir);
  let theirs: RecordedEntry[];
  let plan: Set<string>;
  let copy: CopyList | undefined;
  let objects: Map<string, string>;
  let history: HistoryAt;
  try {
    const entries = await recordUnsavedEntries(projectDir);
    await refuseRepositories(projectDir, entries);
    await clearScratchLeftovers(projectDir);
    await clearUnfinishedCopies(projectDir);
    await tellOlderCopies(projectDir);
    plan = new Set((await splitPlanningPaths(await listAllDirtyPaths(projectDir), projectDir)).planning);
    theirs = entries.filter((entry) => !plan.has(entry.path));
    // n-dx's own tools write the files no commit takes, so a copy of them would never match again.
    const copied = new Set(await withoutNeverCommitted(projectDir, entries.map((entry) => entry.path)));
    const toCopy = entries.filter((entry) => copied.has(entry.path));
    objects = await objectsOfFiles(projectDir, toCopy.filter((entry) => !plan.has(entry.path)));
    history = await readHistory(projectDir);
    if (toCopy.length > 0) copy = await createCopy(projectDir, runId, toCopy);
  } catch (err) {
    throw asRefusal(err) ?? err;
  }

  const unsavedBefore = theirs.map(({ path, file, index, flag }) => ({ path, file, index, ...(flag ? { flag } : {}) }));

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
    await putIndexEntries(projectDir, copy, uncommitted);
    return uncommitted;
  };

  endings.set(projectDir, async () => {
    try {
      await unstageOwnWork(projectDir, [...unsavedBefore, ...await putPlanEntriesBack()]);
      if (!copy || copy.files.length === 0) return;
      const changed = await changedCopiedFiles(projectDir, copy.files);
      if (changed.length === 0) {
        await removeCopy(projectDir, runId);
        return;
      }
      const told = keepUnsavedStart(projectDir)?.told;
      const untold = changed.filter((path) => !told?.has(path));
      if (untold.length === 0) return;
      const note = await formatUnsavedFilesTouched(projectDir, { changed: untold, stashed: await stashedSinceStart(projectDir) });
      warn(withPutBackHint(projectDir, note));
    } catch (err) {
      // The copy stays: nobody could say the files are as they were.
      warn(`The unsaved files could not be checked at the end, so n-dx keeps its copy of them: ${(err as Error).message}`);
    } finally {
      clearKeepUnsavedStart(projectDir);
    }
  });

  const prefix = await repoRelativePrefix(projectDir);
  const start: KeepUnsavedStart = {
    runId,
    runIdTaken: false,
    copied: copy?.files.map((file) => file.path) ?? [],
    ignored: await readIgnored(projectDir, (path) => matchesProjectPath(path, PRD_COMMIT_PATHS, prefix)),
    theirs: objects,
    history,
    stash: await readStash(projectDir),
    told: new Set(),
    toldElsewhere: new Set(),
  };
  setKeepUnsavedStart(projectDir, start);

  const refuseChanged = async (files: readonly CopiedFile[]): Promise<void> => {
    const changed = await changedCopiedFiles(projectDir, files);
    if (changed.length === 0) return;
    for (const path of changed) start.told.add(path);
    const note = await formatUnsavedFilesTouched(projectDir, { changed, stashed: await stashedSinceStart(projectDir) });
    throw new KeepUnsavedRefusal(`The build did not start.\n${withPutBackHint(projectDir, note)}`);
  };

  return {
    unsavedBefore,
    checkAfterReset: () => refuseChanged(copy?.files.filter((file) => !plan.has(file.path)) ?? []),
    async checkBeforeRun(planCommitted) {
      // The commit holds the plan's files now, as the person's hooks left them.
      if (planCommitted && copy && plan.size > 0) {
        copy = await dropFromCopy(projectDir, copy, plan);
        start.copied = copy.files.map((file) => file.path);
      }
      // What n-dx staged for a commit that was rejected is no change of theirs.
      if (!planCommitted) await putPlanEntriesBack();
      await refuseChanged(copy?.files ?? []);
    },
  };
}

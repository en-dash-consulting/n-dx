/**
 * The checks `finalizeRun` makes for a `--keep-unsaved` run: before its first
 * commit, after every commit it tried, and once more at the end. All of them do
 * nothing for a run without the option.
 *
 * @module hench/agent/lifecycle/keep-unsaved-checks
 */

import { join } from "node:path";
import type { RunRecord, UnsavedFile } from "../../schema/index.js";
import { busyIndex } from "../../process/busy-index.js";
import { stashedSinceStart, unstageOwnWork } from "../../process/unsaved-commits.js";
import { listDirtyEntries, recordedPaths, UnsavedFilesUncheckedError } from "../../process/unsaved-files.js";
import {
  committedUnsavedFiles, objectsCommittedElsewhere, objectsCommittedSince,
} from "../../process/unsaved-history.js";
import { objectOf, takeChangedIgnored, wasIgnored } from "../../process/unsaved-ignored.js";
import {
  formatCommittedElsewhere, formatDraftCopies, formatIgnoredFilesChanged, formatIgnoredFilesRefusal, formatNotCommittedInto,
  formatUnsavedFilesTouched,
  sameAs, withPutBackHint,
} from "../../process/unsaved-messages.js";
import { putModesBack } from "../../process/unsaved-modes.js";
import { readTreeFacts } from "../../process/tree-files.js";
import { draftOf, keepUnsavedStart } from "../../process/unsaved-start.js";
import { detail, info } from "../../types/output.js";
import { findUncommittedWork } from "./uncommitted-work-gate.js";

function inCommit(commit: string, path: string, original: string): string {
  const name = `${path} in commit ${commit.slice(0, 8)}`;
  return path === original ? name : sameAs(name, original);
}

/**
 * Files git ignored at the start that a commit since `before` holds, and what
 * one of them held under another name. The commits are read, not the folder:
 * the agent may have changed or deleted the file since.
 */
export async function committedIgnoredFiles(
  projectDir: string, before: { tips: readonly string[]; time?: number }, recorded: ReadonlyArray<Pick<UnsavedFile, "path">>,
): Promise<string[]> {
  const ignored = keepUnsavedStart(projectDir)?.ignored;
  if (!ignored || (ignored.files.size === 0 && ignored.folders.length === 0)) return [];
  const isTheirs = recordedPaths(recorded);
  const found = new Set<string>();
  for (const { commit, path, object, old } of await objectsCommittedSince(projectDir, before)) {
    if (object === "" || isTheirs(path)) continue;
    const original = ignored.held.get(object);
    if (!old && wasIgnored(ignored, path)) found.add(path);
    else if (original !== undefined) found.add(inCommit(commit, path, original));
  }
  return [...found];
}

export interface KeepUnsavedChecksOptions {
  run: RunRecord;
  projectDir: string;
  /** Take the task's completion back; called when a check fails a run that was completed. */
  withdraw: (reason: string) => Promise<void>;
}

export class KeepUnsavedChecks {
  /** Recorded files already named in this run's error, so a later check names only new ones. */
  private readonly told = new Set<string>();
  private readonly toldIgnored = new Set<string>();
  /** Copies of recorded files already named. */
  private readonly toldCopies = new Set<string>();

  constructor(private readonly opts: KeepUnsavedChecksOptions) {}

  /**
   * Run `read`. When git cannot read the folder, nobody can say whether the
   * person's files are as they were, so the run ends failed and says that once.
   * It must still end: a throw here would leave the record "running".
   */
  async read<T>(read: () => Promise<T>): Promise<T | undefined> {
    const { run, projectDir } = this.opts;
    try {
      return await read();
    } catch (err) {
      const isOn = run.unsavedBefore !== undefined || keepUnsavedStart(projectDir) !== undefined;
      if (!isOn || !(err instanceof UnsavedFilesUncheckedError)) throw err;
      detail(`Git: ${(err.cause as Error | undefined)?.message ?? "no answer"}`);
      if (!run.error?.includes(err.message)) await this.fail(err.message);
      return undefined;
    }
  }

  /** End the run as failed for `reason`, beside any reason it already has, and say it. */
  private async fail(reason: string): Promise<void> {
    const { run, projectDir, withdraw } = this.opts;
    const completed = run.status === "completed";
    run.error = !completed && run.error ? `${run.error}\n${reason}` : reason;
    info(`\n${withPutBackHint(projectDir, reason)}`);
    if (!completed) return;
    run.status = "failed";
    await withdraw(reason);
  }

  /** Put recorded files that are not as they were on the run's record, as told. */
  record(paths: readonly string[]): void {
    const { run, projectDir } = this.opts;
    const start = keepUnsavedStart(projectDir);
    for (const path of paths) {
      this.told.add(path);
      start?.told.add(path);
    }
    run.unsavedTouched = [...new Set([...(run.unsavedTouched ?? []), ...paths])];
  }

  /** Whether git's stash got an entry since the start, for the words of a refusal. */
  async stashed(): Promise<boolean> {
    return stashedSinceStart(this.opts.projectDir);
  }

  /** Commits that are not this run's: one that was on another branch at the start can be merged. */
  private get before(): { tips: string[]; time?: number } {
    const { run, projectDir } = this.opts;
    const history = keepUnsavedStart(projectDir)?.history;
    return { ...history, tips: [...run.startHead ? [run.startHead] : [], ...history?.tips ?? []] };
  }

  /** Name new files that hold what a recorded one held, each once. They are the build's work, so the run's outcome stays. */
  private nameCopies(copies: ReadonlyMap<string, string>): void {
    const { run } = this.opts;
    const untold = [...copies].filter(([path]) => !this.toldCopies.has(path));
    if (untold.length === 0) return;
    for (const [path] of untold) this.toldCopies.add(path);
    run.unsavedTouched = [...new Set([...(run.unsavedTouched ?? []), ...untold.map(([path]) => path)])];
    info(`\n${formatDraftCopies(untold.map(([, name]) => name))}`);
  }

  /** Name the copies of recorded files that commits of this run hold. */
  private async nameCommittedCopies(): Promise<void> {
    const { run, projectDir } = this.opts;
    if (!keepUnsavedStart(projectDir)?.theirs.size) return;
    const isTheirs = recordedPaths(run.unsavedBefore ?? []);
    const copies = new Map<string, string>();
    for (const { commit, path, object, old } of (await this.read(() => objectsCommittedSince(projectDir, this.before))) ?? []) {
      if (old || isTheirs(path) || this.toldCopies.has(path)) continue;
      const original = await draftOf(projectDir, object);
      if (original !== undefined) copies.set(path, inCommit(commit, path, original));
    }
    this.nameCopies(copies);
  }

  /** Give recorded files their old permissions back. The paths where that failed are not as they were. */
  async putModesBack(): Promise<string[]> {
    return putModesBack(this.opts.projectDir, this.opts.run.unsavedBefore ?? []);
  }

  /**
   * The recorded files a commit of this run holds. The agent can commit for
   * itself, so the commits are read. A copy of one under a new name is only named.
   */
  async committed(): Promise<string[]> {
    const { run, projectDir } = this.opts;
    await this.nameCommittedCopies();
    const theirs = keepUnsavedStart(projectDir)?.theirs;
    return (await this.read(() => committedUnsavedFiles(projectDir, this.before, run.unsavedBefore ?? [], theirs))) ?? [];
  }

  /** Fail the run when another branch or a tag got a commit that holds what the person had unsaved, or git ignored. */
  private async refuseElsewhere(): Promise<void> {
    const { projectDir } = this.opts;
    const start = keepUnsavedStart(projectDir);
    if (!start || start.theirs.size + start.ignored.held.size === 0) return;
    const originalOf = (object: string): string | undefined => start.theirs.get(object) ?? start.ignored.held.get(object);
    const committed = await this.read(() =>
      objectsCommittedElsewhere(projectDir, start.history, (object) => originalOf(object) !== undefined));
    const found = new Set((committed ?? []).map(({ commit, path, object }) => inCommit(commit, path, originalOf(object)!)));
    const untold = [...found].filter((name) => !start.toldElsewhere.has(name));
    for (const name of untold) start.toldElsewhere.add(name);
    if (untold.length > 0) await this.fail(formatCommittedElsewhere(untold));
  }

  /**
   * Before anything is staged or committed: a file git ignored at the start and
   * would now take fails the run, and nothing is committed. So does what it held
   * under another name, in the folder or staged. A copy of an unsaved file is only named.
   */
  async refuseIgnored(): Promise<void> {
    const { run, projectDir } = this.opts;
    const ignored = keepUnsavedStart(projectDir)?.ignored;
    if (!ignored || run.status !== "completed") return;
    const isTheirs = recordedPaths(run.unsavedBefore ?? []);
    const entries = await this.read(() => listDirtyEntries(projectDir));
    const { root } = await readTreeFacts(projectDir);
    const found: string[] = [];
    const copies = new Map<string, string>();
    for (const { path, staged, index } of entries ?? []) {
      if (isTheirs(path)) continue;
      if (wasIgnored(ignored, path)) {
        found.push(path);
        continue;
      }
      const object = await objectOf(join(root, path), ignored.format);
      const original = ignored.held.get(object) ?? (staged ? ignored.held.get(index.split(" ")[1]!) : undefined);
      const draft = original === undefined ? await draftOf(projectDir, object) : undefined;
      if (original !== undefined) found.push(sameAs(path, original));
      if (draft !== undefined) copies.set(path, sameAs(path, draft));
    }
    const committed = await this.committedIgnored();
    if (found.length > 0 || committed.length > 0) {
      await this.fail(formatIgnoredFilesRefusal(found.filter((path) => !committed.includes(path)), committed));
    }
    this.nameCopies(copies);
    await this.refuseElsewhere();
  }

  /**
   * Before anything is staged: a commit while somebody is in the middle of a
   * merge, a pick or a conflict would become part of it, or end it with the
   * conflicts as they are. So n-dx makes none, and the run fails.
   */
  async refuseOperation(): Promise<void> {
    const { run, projectDir } = this.opts;
    if (!keepUnsavedStart(projectDir) || run.status !== "completed") return;
    const why = await this.read(() => busyIndex(projectDir, run.unsavedBefore ?? []));
    if (why) await this.fail(formatNotCommittedInto(why));
  }

  /** {@link committedIgnoredFiles} of this run, each told once. */
  private async committedIgnored(): Promise<string[]> {
    const { run, projectDir } = this.opts;
    const found = (await this.read(() => committedIgnoredFiles(projectDir, this.before, run.unsavedBefore ?? []))) ?? [];
    const untold = found.filter((name) => !this.toldIgnored.has(name));
    for (const name of untold) {
      this.toldIgnored.add(name);
      keepUnsavedStart(projectDir)?.told.add(name);
    }
    return untold;
  }

  /**
   * After a commit was tried, whether it went through or not: its hooks may
   * have changed the person's files either way. One that is not as it was ends
   * the run as failed, and so does a commit n-dx refused to make.
   */
  async afterCommit(): Promise<void> {
    const { run, projectDir } = this.opts;
    const start = keepUnsavedStart(projectDir);
    const refused = start?.refusedCommit;
    delete start?.refusedCommit;
    if (refused && !run.error?.includes(refused)) await this.fail(refused);
    if (run.unsavedBefore) {
      const otherModes = await this.putModesBack();
      const left = await this.read(() => findUncommittedWork({ projectDir, unsavedBefore: run.unsavedBefore }));
      const committed = (await this.committed()).filter((path) => !this.told.has(path));
      const changed = [...new Set([...left?.unsavedBefore ?? [], ...otherModes])]
        .filter((path) => !this.told.has(path) && !committed.includes(path));
      if (changed.length > 0 || committed.length > 0) {
        this.record([...changed, ...committed]);
        await this.fail(await formatUnsavedFilesTouched(projectDir, { changed, committed, stashed: await this.stashed() }));
      }
    }
    const ignored = await this.committedIgnored();
    if (ignored.length > 0) await this.fail(formatIgnoredFilesRefusal([], ignored));
    await this.refuseElsewhere();
  }

  /** At the end: what the run staged and did not commit is unstaged, and ignored files it wrote are named. */
  async atTheEnd(): Promise<void> {
    const { run, projectDir } = this.opts;
    const start = keepUnsavedStart(projectDir);
    if (!start) return;
    try {
      await this.read(() => unstageOwnWork(projectDir, run.unsavedBefore ?? []));
    } catch (err) {
      info(`⚠ Git's index could not be put back to what it was before the build: ${(err as Error).message}`);
    }
    const written = await takeChangedIgnored(projectDir, start.ignored);
    if (written.length > 0) info(`\n${formatIgnoredFilesChanged(written)}`);
  }
}

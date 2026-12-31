/**
 * The checks `finalizeRun` makes for a `--keep-unsaved` run: before its first
 * commit, after every commit it tried, and once more at the end. All of them do
 * nothing for a run without the option.
 *
 * @module hench/agent/lifecycle/keep-unsaved-checks
 */

import type { RunRecord } from "../../schema/index.js";
import { stashedSinceStart, unstageOwnWork } from "../../process/unsaved-commits.js";
import { listDirtyEntries, recordedPaths, UnsavedFilesUncheckedError } from "../../process/unsaved-files.js";
import {
  committedUnsavedFiles, objectsCommittedElsewhere, objectsCommittedSince,
} from "../../process/unsaved-history.js";
import { sameAsIgnored, takeChangedIgnored, wasIgnored } from "../../process/unsaved-ignored.js";
import {
  formatCommittedElsewhere, formatIgnoredFilesChanged, formatIgnoredFilesRefusal, formatUnsavedFilesTouched, withPutBackHint,
} from "../../process/unsaved-messages.js";
import { readTreeFacts } from "../../process/tree-files.js";
import { keepUnsavedStart } from "../../process/unsaved-start.js";
import { detail, info } from "../../types/output.js";
import { findUncommittedWork } from "./uncommitted-work-gate.js";

const inCommit = (commit: string, path: string, original: string): string =>
  `${path} in commit ${commit.slice(0, 8)}${path === original ? "" : ` (it holds the same as ${original})`}`;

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

  /** The recorded files a commit of this run holds. The agent can commit for itself, so the commits are read. */
  async committed(): Promise<string[]> {
    const { run, projectDir } = this.opts;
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
   * would now take fails the run, and nothing is committed.
   */
  async refuseIgnored(): Promise<void> {
    const { run, projectDir } = this.opts;
    const ignored = keepUnsavedStart(projectDir)?.ignored;
    if (!ignored || run.status !== "completed") return;
    const isTheirs = recordedPaths(run.unsavedBefore ?? []);
    const entries = await this.read(() => listDirtyEntries(projectDir));
    const { root } = await readTreeFacts(projectDir);
    const found: string[] = [];
    for (const { path } of entries ?? []) {
      if (isTheirs(path)) continue;
      const original = wasIgnored(ignored, path) ? path : await sameAsIgnored(root, ignored, path);
      if (original !== undefined) found.push(original === path ? path : `${path} (it holds the same as ${original})`);
    }
    const committed = await this.committedIgnored();
    if (found.length > 0 || committed.length > 0) {
      await this.fail(formatIgnoredFilesRefusal(found.filter((path) => !committed.includes(path)), committed));
    }
    await this.refuseElsewhere();
  }

  /**
   * Files git ignored at the start that a commit of this run holds, and what one
   * of them held under another name, each told once. The commits are read, not
   * the folder: the agent may have changed or deleted the file since.
   */
  private async committedIgnored(): Promise<string[]> {
    const { run, projectDir } = this.opts;
    const ignored = keepUnsavedStart(projectDir)?.ignored;
    if (!ignored || (ignored.files.size === 0 && ignored.folders.length === 0)) return [];
    const isTheirs = recordedPaths(run.unsavedBefore ?? []);
    const found = new Set<string>();
    for (const { commit, path, object, old } of (await this.read(() => objectsCommittedSince(projectDir, this.before))) ?? []) {
      if (object === "" || isTheirs(path)) continue;
      const original = ignored.held.get(object);
      if (!old && wasIgnored(ignored, path)) found.add(path);
      else if (original !== undefined) found.add(inCommit(commit, path, original));
    }
    const untold = [...found].filter((name) => !this.toldIgnored.has(name));
    for (const name of untold) this.toldIgnored.add(name);
    return untold;
  }

  /**
   * After a commit was tried, whether it went through or not: its hooks may
   * have changed the person's files either way. One that is not as it was ends
   * the run as failed.
   */
  async afterCommit(): Promise<void> {
    const { run, projectDir } = this.opts;
    if (run.unsavedBefore) {
      const left = await this.read(() => findUncommittedWork({ projectDir, unsavedBefore: run.unsavedBefore }));
      const committed = (await this.committed()).filter((path) => !this.told.has(path));
      const changed = (left?.unsavedBefore ?? []).filter((path) => !this.told.has(path) && !committed.includes(path));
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

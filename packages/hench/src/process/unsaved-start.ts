/**
 * What a `--keep-unsaved` invocation found when it started, kept in memory for
 * as long as it runs: the copy it made, what git ignored and what the stash
 * held. Every commit n-dx makes and every check of the person's files asks for
 * it, by project folder. Absent means the option is not in use, and nothing
 * may then behave differently.
 *
 * It is not on the run record: the list of ignored files can be long, and it
 * describes the invocation, not one run of a loop.
 *
 * @module hench/process/unsaved-start
 */

import { resolve } from "node:path";
import type { HistoryAt } from "./unsaved-history.js";
import type { IgnoredAtStart } from "./unsaved-ignored.js";

export interface KeepUnsavedStart {
  /** Id of the invocation's first run, and the name of its copy. */
  runId: string;
  /** Set once the first run has taken {@link runId}. */
  runIdTaken: boolean;
  /** Paths of the files the copy holds; empty when nothing was unsaved and there is no copy. */
  copied: string[];
  ignored: IgnoredAtStart;
  /** The person's file each git object would hold the content of, had it been committed. */
  theirs: ReadonlyMap<string, string>;
  /** Where every branch stood. */
  history: HistoryAt;
  /** Commits of the stash entries, newest first. */
  stash: string[];
  /** Copied files already named as not as they were, so the end names only the others. */
  told: Set<string>;
  /** Commits on other branches that were named, so the next run of a loop does not fail for them again. */
  toldElsewhere: Set<string>;
}

const DEFAULT_COMMIT_TIMEOUT = 30_000;
/** With the option a commit's hooks are the person's, and stopping one midway can lose their files. */
const KEEP_UNSAVED_COMMIT_TIMEOUT = 300_000;

const starts = new Map<string, KeepUnsavedStart>();

export function setKeepUnsavedStart(projectDir: string, start: KeepUnsavedStart): void {
  starts.set(resolve(projectDir), start);
}

export function keepUnsavedStart(projectDir: string): KeepUnsavedStart | undefined {
  return starts.get(resolve(projectDir));
}

export function clearKeepUnsavedStart(projectDir: string): void {
  starts.delete(resolve(projectDir));
}

/** How long a commit of n-dx's own may take in this folder. */
export function commitTimeout(projectDir: string): number {
  return keepUnsavedStart(projectDir) ? KEEP_UNSAVED_COMMIT_TIMEOUT : DEFAULT_COMMIT_TIMEOUT;
}

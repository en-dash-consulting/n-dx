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
import { readTreeFacts } from "./tree-files.js";
import type { Drafts } from "./unsaved-drafts.js";
import { wasCommitted, type HistoryAt } from "./unsaved-history.js";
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
  theirs: Drafts["held"];
  /** Those of {@link theirs} with other line ends than git would commit, with all forms of the file. */
  theirForms: Drafts["forms"];
  /** Where every branch stood. */
  history: HistoryAt;
  /** Whether a commit from before the start held an object, for those that were asked about. */
  inHistory: Map<string, boolean>;
  /** Commits of the stash entries, newest first. */
  stash: string[];
  /** Copied files already named as not as they were, and ignored ones in a commit, so the end names only the others. */
  told: Set<string>;
  /** Commits on other branches that were named, so the next run of a loop does not fail for them again. */
  toldElsewhere: Set<string>;
  /** What was said of files left staged at the end of a run, and why, so each is said once. */
  leftStaged: Set<string>;
  /** The plan's files, which n-dx itself stages and goes on writing while a run works. */
  isPlanFile: (path: string) => boolean;
  /** Index entries n-dx staged a newer version over, by path, for when no commit follows. */
  stagedOver: Map<string, string>;
  /** Why n-dx refused to make a commit of its own, until the run has failed for it. */
  refusedCommit?: string;
  /** Where HEAD was before a commit of n-dx's own, until what its hooks did to it is put right. */
  settling?: { before: string | undefined };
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

/**
 * The person's unsaved file a git object holds the content of; undefined for
 * none, and for content a commit from before the start held.
 */
export async function draftOf(projectDir: string, object: string): Promise<string | undefined> {
  const start = keepUnsavedStart(projectDir);
  const original = start?.theirs.get(object);
  if (!start || original === undefined) return undefined;
  const { root } = await readTreeFacts(projectDir);
  for (const form of start.theirForms.get(object) ?? [object]) {
    // When git cannot say, it is named: once too often is better than not at all.
    if (await wasCommitted(root, form, start.history.tips).catch(() => false)) return undefined;
  }
  return original;
}

/** How long a commit of n-dx's own may take in this folder. */
export function commitTimeout(projectDir: string): number {
  return keepUnsavedStart(projectDir) ? KEEP_UNSAVED_COMMIT_TIMEOUT : DEFAULT_COMMIT_TIMEOUT;
}

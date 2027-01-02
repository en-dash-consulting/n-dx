/**
 * Why nothing was done to a person's files, as `hench save-points` and
 * `hench unsaved` answer it: a code for the app, and a sentence for people.
 *
 * @module hench/process/save-point-refusal
 */

import { BuildsUnreadableError } from "./checkout-builds.js";
import { isExecutableOnPath } from "./exec.js";
import { UnsavedFilesUncheckedError } from "./known-tree.js";
import { UnsavedCopyError } from "./unsaved-copy.js";
import { UnsavedFilesUnreadableError } from "./unsaved-files.js";

export type RefusalCode =
  | "usage" | "needs-yes" | "not-found" | "other-folder" | "no-repository" | "build-running" | "git-busy"
  | "unreadable" | "not-saved" | "files-differ" | "repository-changed" | "in-the-way" | "changed-meanwhile" | "half-done"
  | "not-set-up" | "copy-damaged" | "not-written" | "not-undone" | "not-noted" | "failed"
  | SaveRefusalCode;

/** Why `hench unsaved save` saved none of the files it was given. */
export type SaveRefusalCode =
  | "changed-since" | "ignored" | "deleted" | "inner-repository" | "git-locked" | "no-name" | "staged-other" | "taken-out"
  | "hook-refused" | "hook-words" | "hook-changed" | "hook-in-the-way";

/** A file that was to be saved, as it is now. */
export interface FileVersion {
  /** Repository-relative. */
  path: string;
  /** `hashFile` of it. */
  fingerprint: string;
  /** What is staged of it when that is another version: mode and object, or `deleted`. */
  staged?: string;
  /** The version they had before a hook changed it, for `putMineBack`. It goes along when the changed one is saved. */
  mine?: string;
}

/**
 * Nothing was done, or all of it was undone but for what somebody changed
 * meanwhile, unless the code is `not-undone` or `not-noted` (all of it was
 * done). The message is a sentence for people, and
 * `advice` what they can do; {@link withOutcome} puts the two together with what became of the folder.
 */
export class SavePointRefused extends Error {
  constructor(
    readonly code: RefusalCode, message: string, readonly files: readonly string[] = [], cause?: unknown, readonly advice = "",
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "SavePointRefused";
  }
}

/** None of the files was saved. `versions` has each of them as it is now, for a second try. */
export class FilesNotSaved extends SavePointRefused {
  constructor(
    code: RefusalCode, message: string, files: readonly string[] = [], readonly versions: readonly FileVersion[] = [], cause?: unknown,
    advice = "",
  ) {
    super(code, message, files, cause, advice);
    this.name = "FilesNotSaved";
  }
}

/** Any error as a refusal that also says what became of the folder. Say there only what was looked at. */
export function withOutcome(err: unknown, outcome: string, code?: RefusalCode): SavePointRefused {
  const { message, files, advice, ...refusal } = asRefusal(err);
  return new SavePointRefused(code ?? refusal.code, `${message.replace(/\.$/, "")}${outcome}${advice && ` ${advice}`}`, files, err);
}

export const reasonOf = (err: unknown): string => (err instanceof Error ? err.message : String(err)).trim().replace(/\.$/, "");

const cannotRead = (paths: readonly string[], cause: unknown): SavePointRefused =>
  new SavePointRefused("unreadable", "Some files or folders can't be read.", paths, cause);

/** The refusal when git gave no answer where there is a repository. */
export function gitUnread(cause?: unknown): SavePointRefused {
  return isExecutableOnPath("git")
    ? new SavePointRefused(
      "failed", "Git could not read this folder.", [], cause, "Try again. If it says the same, `git status` in this folder says why.",
    )
    : new SavePointRefused("failed", "n-dx can't find git on this computer.", [], cause, "Install git, then try again.");
}

/** Any error of the functions here as a refusal. */
export function asRefusal(err: unknown): SavePointRefused {
  if (err instanceof SavePointRefused) return err;
  if (err instanceof UnsavedFilesUnreadableError) return cannotRead(err.paths, err);
  if (err instanceof UnsavedFilesUncheckedError) return gitUnread(err);
  if (err instanceof BuildsUnreadableError) {
    return new SavePointRefused(
      "unreadable", `n-dx can't read ${err.path}, so it can't tell whether a build is running there.`, [], err,
      "Allow n-dx to read it, then try again.",
    );
  }
  if (err instanceof UnsavedCopyError) {
    if (err.cause instanceof SavePointRefused) return err.cause;
    if (err.cause instanceof UnsavedFilesUnreadableError) return cannotRead(err.paths.length > 0 ? err.paths : err.cause.paths, err);
    return new SavePointRefused("not-saved", `The save point could not be made: ${reasonOf(err)}.`, err.paths, err);
  }
  return new SavePointRefused("failed", `It did not work: ${reasonOf(err)}.`, [], err);
}

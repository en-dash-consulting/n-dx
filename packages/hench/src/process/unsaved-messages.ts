/**
 * What a `--keep-unsaved` run says about the person's files. The words blame
 * nobody: n-dx cannot know who changed them. They go onto the run record and
 * into the dashboard, so none holds a command or the path of the copy; a
 * terminal gets the command on a line of its own.
 *
 * @module hench/process/unsaved-messages
 */

import { keepUnsavedStart } from "./unsaved-start.js";

export const COPY_KEPT = "n-dx kept a copy of them as they were before the build, on this computer.";

const list = (paths: readonly string[]): string => paths.map((path) => `  ${path}`).join("\n");

/** `text` as a terminal shows it: the line after {@link COPY_KEPT} says how to get the files back. */
export function withPutBackHint(projectDir: string, text: string, isTTY = Boolean(process.stdout.isTTY)): string {
  const start = keepUnsavedStart(projectDir);
  if (!isTTY || !start || start.copied.length === 0) return text;
  return text.replace(COPY_KEPT, `${COPY_KEPT}\nTo get them back: ndx hench unsaved put-back ${start.runId}`);
}

export interface UnsavedFilesNote {
  /** Recorded files that are not as they were. */
  changed: readonly string[];
  /** Recorded files a commit took. */
  committed?: readonly string[];
  /** The run's own work this leaves uncommitted, named without commands. */
  own?: readonly string[];
  /** The stash got an entry while the build was running. */
  stashed?: boolean;
}

/** Recorded files that are not as they were, and that a copy of them is kept. */
export function formatUnsavedFilesTouched(note: UnsavedFilesNote): string {
  const { changed, committed = [], own = [], stashed } = note;
  const parts: string[] = [];
  if (committed.length > 0) {
    parts.push(
      "⚠ These files were unsaved before the build and were committed while it was running:\n" +
        `${list(committed)}\nThe commit was left as it is.`,
    );
  }
  if (changed.length > 0) {
    parts.push(
      "⚠ These files were unsaved before the build and are not as they were. They changed while it was running:\n" +
        `${list(changed)}\nn-dx did not commit them and did not put them back.`,
    );
  }
  if (parts.length > 0) {
    if (stashed) parts.push("Git's stash got a new entry while the build was running. The files may be in it.");
    parts.push(COPY_KEPT);
  }
  if (own.length > 0) {
    parts.push(`The build's own work is not committed. It is still in the folder:\n${list(own)}`);
  }
  return parts.join("\n");
}

/** Files git ignored at the start, or that hold what one of them held, that would go into a commit or did. */
export function formatIgnoredFilesRefusal(uncommitted: readonly string[], committed: readonly string[]): string {
  const parts: string[] = [];
  if (committed.length > 0) {
    parts.push(
      "⚠ Git ignored these before the build, and they were committed while it was running:\n" +
        `${list(committed)}\nThe commit was left as it is. Look at it before you share it: such a file can hold a password.`,
    );
  }
  if (uncommitted.length > 0) {
    parts.push(
      "⚠ Git ignored these before the build, and a commit would take them now:\n" +
        `${list(uncommitted)}\nn-dx did not commit them, because such a file can hold a password. The build's work is still in the folder.`,
    );
  }
  return parts.join("\n");
}

const MAX_IGNORED_NAMED = 10;

/** One line for ignored files the build wrote and ignored folders that are gone; the run goes on. */
export function formatIgnoredFilesChanged(paths: readonly string[]): string {
  const rest = paths.length - MAX_IGNORED_NAMED;
  const named = paths.slice(0, MAX_IGNORED_NAMED).join(", ");
  return `Git ignores these, and they changed or are gone since the build started: ${named}` +
    `${rest > 0 ? ` and ${rest} more` : ""}. n-dx kept no copy of them.`;
}

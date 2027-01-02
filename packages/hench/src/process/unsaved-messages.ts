/**
 * What a `--keep-unsaved` run says about the person's files. The words blame
 * nobody: n-dx cannot know who changed them. They go onto the run record and
 * into the dashboard, so none holds a command or the path of the copy; a
 * terminal gets the command on a line of its own. The one exception is a
 * version only git's object store holds: nothing but a command shows it.
 *
 * @module hench/process/unsaved-messages
 */

import type { DraftCopy, HookVersion, IgnoredUnchecked } from "../schema/index.js";
import { getCurrentHead } from "./exec.js";
import { lostFromCopy } from "./unsaved-copy.js";
import { wasIgnored } from "./unsaved-ignored.js";
import { keepUnsavedStart } from "./unsaved-start.js";

export const COPY_KEPT = "n-dx kept a copy of them as they were before the build, on this computer.";

const list = (paths: readonly string[]): string => paths.map((path) => `  ${path}`).join("\n");

/**
 * What is true of the copy of `paths` right now: the build can have changed or
 * deleted it, since it lies in the project's own git directory.
 */
export async function sayCopyKept(projectDir: string, paths: readonly string[]): Promise<string> {
  const start = keepUnsavedStart(projectDir);
  if (!start) return COPY_KEPT;
  const copied = paths.filter((path) => start.copied.includes(path));
  const ignored = paths.filter((path) => !copied.includes(path) && wasIgnored(start.ignored, path));
  if (ignored.length > 0) {
    if (ignored.length === paths.length) return "n-dx kept no copy of them, because git ignored them.";
    const others = await sayCopyKept(projectDir, paths.filter((path) => !ignored.includes(path)));
    return `${others}\nn-dx kept no copy of these, because git ignored them:\n${list(ignored)}`;
  }
  const lost = await lostFromCopy(projectDir, start.runId, copied);
  if (lost.length === 0) return COPY_KEPT;
  if (lost.length === copied.length) {
    return "n-dx had kept a copy of them, but it was changed or deleted while the build was running, so it can't give them back.";
  }
  return `${COPY_KEPT}\nIts copy of these was changed or deleted while the build was running, so it can't give them back:\n${list(lost)}`;
}

/** `text` as a terminal shows it: the line after {@link COPY_KEPT} says how to get the files back. */
export function withPutBackHint(projectDir: string, text: string, isTTY = Boolean(process.stdout.isTTY)): string {
  const start = keepUnsavedStart(projectDir);
  if (!isTTY || !start || start.copied.length === 0) return text;
  return text.replace(COPY_KEPT, `${COPY_KEPT}\nTo get them back: ndx hench unsaved put-back ${start.runId}`);
}

const SAME_AS = "(it holds the same as ";
/** A path and the person's file whose content it holds. */
export const sameAs = (path: string, original: string): string => `${path} ${SAME_AS}${original})`;

/**
 * What n-dx took out of its own commit after a hook put it there.
 *
 * @param what.putBack Files the commit has in n-dx's version instead of the hook's.
 */
export function formatTakenOut(
  what: { unsaved: number; ignored: number; copies: readonly string[]; putBack?: readonly string[] },
): string {
  const out = [
    ...(what.unsaved > 0 ? [`${what.unsaved} file(s) that were unsaved before the build`] : []),
    ...(what.ignored > 0 ? [`${what.ignored} file(s) that git ignored before the build`] : []),
    ...what.copies,
  ];
  return [
    ...(out.length > 0 ? [`⚠ A commit hook added files to n-dx's commit; n-dx took ${out.join(" and ")} out of it.`] : []),
    ...(what.putBack?.length
      ? [`⚠ A commit hook changed files in n-dx's commit; n-dx took the hook's ${what.putBack.join(" and ")} out of it ` +
        "and kept the version from before the hook."]
      : []),
  ].join("\n");
}

/** What a commit hook staged that was the person's alone and is in no file any more: n-dx makes no commit. */
export function formatOnlyStaged(names: readonly string[]): string {
  return "⚠ A commit hook staged these, and no file holds this version any more:\n" +
    `${list(names)}\nThey were unsaved before the build, or git ignored them, or they hold the same as such a file. ` +
    "n-dx did not commit.";
}

/** With how its file is named. */
interface NamedVersion extends HookVersion { name: string }

/**
 * {@link formatOnlyStaged}, and where each version is now: `left` is staged,
 * and git has the others under the name of their object.
 */
export function formatHookVersions(left: readonly NamedVersion[], others: readonly NamedVersion[]): string {
  const parts = [formatOnlyStaged([...left, ...others].map(({ name }) => name).sort())];
  if (left.length > 0) {
    parts.push("These are still staged. Save them somewhere before you unstage them:", list(left.map(({ path }) => path).sort()));
  }
  if (others.length > 0) {
    parts.push(
      "The hook's version of these is not staged, because something else is staged of them or git could not write its index. " +
        "Git still has it for a while, and this command shows it:",
      list(others.map(({ path, object }) => `${path}: git cat-file -p ${object}`).sort()),
    );
  }
  return parts.join("\n");
}

/** The build's own work holds what was the person's alone, so n-dx does not hand it to git. */
export const formatNotHanded = (names: readonly string[]): string =>
  `the commit would hold what was unsaved or ignored before the build: ${names.join(", ")}. ` +
  "Save an unsaved one in git first, or take its content out of the build's file. One that git ignores and that is only left over " +
  "from an earlier build can be deleted";

/** n-dx could not say what its commit would hold. */
export function formatNotLookedAt(reason: string): string {
  return `⚠ n-dx could not check what its commit would hold, so it did not commit. The work is still in the folder. The reason: ${reason}`;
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

/** Recorded files that are not as they were, and whether a copy of them is kept. */
export async function formatUnsavedFilesTouched(projectDir: string, note: UnsavedFilesNote): Promise<string> {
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
    parts.push(await sayCopyKept(projectDir, [...committed, ...changed]));
  }
  if (own.length > 0) {
    parts.push(`The build's own work is not committed. It is still in the folder:\n${list(own)}`);
  }
  return parts.join("\n");
}

/** The way on for a file that holds the same as one git ignores. */
const COPY_WAY_ON = "Where two files hold the same: if the one git ignores is only left over from an earlier build, delete it there. " +
  "If it is private, take its content out of the other one. Then commit the build's work, or set it aside and build again.";

/** Files git ignored at the start, or that hold what one of them held, that would go into a commit or did. */
export function formatIgnoredFilesRefusal(uncommitted: readonly string[], committed: readonly string[]): string {
  const parts: string[] = [];
  if (committed.length > 0) {
    parts.push(
      "⚠ Git ignored these before the build, and they were committed while it was running:\n" +
        `${list(committed)}\nThe commit was left as it is. Look at it before you share it: such a file can hold a password. ` +
        "Taking the file out in a later commit leaves it in the history.",
    );
  }
  if (uncommitted.length > 0) {
    parts.push(
      "⚠ Git ignored these before the build, and a commit would take them now:\n" +
        `${list(uncommitted)}\nn-dx did not commit them, because such a file can hold a password. The build's work is still in the folder.` +
        (uncommitted.some((name) => name.includes(SAME_AS)) ? `\n${COPY_WAY_ON}` : ""),
    );
  }
  return parts.join("\n");
}

/** Files of the build that hold what a file held that was unsaved before. The run fails, and the person says what happens to them. */
export function formatDraftCopies(copies: readonly DraftCopy[]): string {
  const originals = (of: readonly DraftCopy[]): string => [...new Set(of.map(({ copyOf }) => copyOf))].join(", ");
  const named = (of: readonly DraftCopy[]): string =>
    list(of.map(({ path, copyOf, commit }) => sameAs(commit ? `${path} in commit ${commit.slice(0, 8)}` : path, copyOf)));
  const committed = copies.filter(({ commit }) => commit);
  const uncommitted = copies.filter(({ commit }) => !commit);
  const parts: string[] = [];
  if (committed.length > 0) {
    parts.push(
      "⚠ These files hold the same as files that were unsaved before the build, and they were committed while it was running:\n" +
        `${named(committed)}\nThe commit was left as it is. Look at it before you share it.\n` +
        `To keep it, save the originals in git as well: ${originals(committed)}.\n` +
        "If you don't want it, take it back, save the originals and build again.",
    );
  }
  if (uncommitted.length > 0) {
    parts.push(
      "⚠ These files hold the same as files that were unsaved before the build:\n" +
        `${named(uncommitted)}\nn-dx did not commit, because the commit would hold what you have not saved in git yet. ` +
        "The build's work is still in the folder.\n" +
        `Save the originals in git first: ${originals(uncommitted)}.\n` +
        "Then commit the build's work as well, or set it aside and build again.",
    );
  }
  return parts.join("\n");
}

/** Files that stay staged at the end, because what is staged of them is nowhere else. */
export function formatLeftStaged(paths: readonly string[]): string {
  return "⚠ These files were staged while the build was running, and what is staged of them is not what they are now, " +
    `so n-dx left them staged:\n${list(paths)}`;
}

/** The index of a merge or a conflict somebody is in the middle of, and which of the person's own files are in it. */
export function formatIndexLeftAlone(why: string, theirs: readonly string[]): string {
  const line = `⚠ ${why}, so n-dx left everything that is staged as it is: ` +
    "look at what is staged before you commit, because changes of the build can be among it.";
  if (theirs.length === 0) return line;
  return `${line}\nThese are staged now, and they were unsaved before the build or ignored by git:\n${list(theirs)}`;
}

/** A build that is done while somebody is in the middle of a merge, a pick or a conflict in the folder. */
export function formatNotCommittedInto(why: string): string {
  return `⚠ ${why}, so n-dx did not commit the build's work. It is still in the folder.`;
}

/**
 * n-dx ends without its clean-up. The command is in it also outside a terminal:
 * nothing else says that there is a copy when no run's record was written.
 */
export function formatNotCleanedUp(projectDir: string): string {
  const start = keepUnsavedStart(projectDir);
  const isUnsettled = start?.settling && getCurrentHead(projectDir) !== start.settling.before;
  const line = "\n⚠ n-dx ended before it could clean up: what the build staged may still be staged. " +
    "Look at what is staged before you commit." +
    (isUnsettled ? "\nIts last commit can hold files of yours that a commit hook put in. Look at that commit before you share it." : "");
  if (!start?.copied.length) return line;
  return `${line}\nn-dx has a copy of your unsaved files as they were before the build, on this computer.\n` +
    "To see what is in it: ndx hench unsaved list";
}

/** What a commit on another branch or a tag holds that was the person's alone before. */
export function formatCommittedElsewhere(names: readonly string[]): string {
  return "⚠ These were unsaved before the build, or ignored by git, and they were committed on another branch while it was running:\n" +
    `${list(names)}\nThe commit was left as it is. Look at it before you share that branch: a push takes them along.`;
}

const MAX_IGNORED_NAMED = 10;

/** The first of `paths` in one line, and how many more there are. */
function firstOf(paths: readonly string[]): string {
  const rest = paths.length - MAX_IGNORED_NAMED;
  return `${paths.slice(0, MAX_IGNORED_NAMED).join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`;
}

/** One line for ignored files the build wrote and ignored folders that are gone; the run goes on. */
export function formatIgnoredFilesChanged(paths: readonly string[]): string {
  return `Git ignores these, and they changed or are gone since the build started: ${firstOf(paths)}. n-dx kept no copy of them.`;
}

const WHY_UNCHECKED: Record<IgnoredUnchecked["why"], (names: string) => string> = {
  unreadable: (names) => `n-dx could not read these, which git ignores: ${names}.`,
  "too-many": (names) => `n-dx could not look at every file in these folders, which git ignores, because there are too many: ${names}.`,
  changed: (names) => `n-dx could not compare these large files, which git ignores, because they changed or are gone: ${names}.`,
};

/** What git ignores and n-dx could not read or compare; the run goes on. */
export function formatUnchecked(unchecked: readonly IgnoredUnchecked[]): string {
  const lines = (Object.keys(WHY_UNCHECKED) as IgnoredUnchecked["why"][]).flatMap((why) => {
    const paths = unchecked.filter((one) => one.why === why).map(({ path }) => path);
    return paths.length > 0 ? [`⚠ ${WHY_UNCHECKED[why](firstOf(paths))}`] : [];
  });
  return [...lines, "The build goes on, but n-dx can't tell when a commit holds the same as one of them."].join("\n");
}

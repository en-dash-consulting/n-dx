/**
 * `hench unsaved` — the copies a `--keep-unsaved` build keeps of the files that
 * were unsaved before it: which there are, putting files back, and being done
 * with one. The app reads the JSON; it starts hench and never imports it. With
 * `--format=json` a refusal is an answer too, as `hench save-points` gives it:
 * `{ ok: false, code, said, files }`, with exit code 1. Saving files somebody
 * added is in `unsaved-save.ts`.
 *
 * None of them runs while a build runs in this folder: the files are held to
 * what they were, and one put back would count as changed by the build. Nor does
 * a build start while files are put back or a copy is deleted.
 *
 * @module hench/cli/commands/unsaved
 */

import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { askYesNoWithSuspendedSigint } from "../../agent/lifecycle/shared.js";
import { operationName } from "../../process/git-operation.js";
import { readKnownTree, UnsavedFilesUncheckedError } from "../../process/known-tree.js";
import { asRefusal, FilesNotSaved, reasonOf, SavePointRefused, type RefusalCode } from "../../process/save-point-refusal.js";
import { aloneInFolder, refuseDuringBuild } from "../../process/save-points.js";
import { isOfWorktree, readCopies, removeCopy, worktreeOf, type CopyList } from "../../process/unsaved-copy.js";
import { countReplaced, putBack, readCopyStates, type CopyState } from "../../process/unsaved-put-back.js";
import { resolveHenchPaths } from "../../store/paths.js";
import { loadRun } from "../../store/runs.js";
import { CLIError } from "../errors.js";
import { result } from "../output.js";
import { actOnFiles, isSaveSubcommand, SAVE_SUBCOMMANDS } from "./unsaved-save.js";

export const UNSAVED_SUBCOMMANDS = ["list", "put-back", "done", ...SAVE_SUBCOMMANDS] as const;

const USAGE = "Usage: hench unsaved list|put-back|done [run-id] [--path=<file>] [--yes] [--format=json] [dir]\n"
  + "       hench unsaved files|save|put-mine-back [--only] [--format=json] [dir]";

/** One copy, as `hench unsaved list --format=json` prints it. */
export interface UnsavedCopyReport {
  run: string;
  createdAt: string;
  files: CopyState[];
  /** Files it holds no copy of, because git ignores them: only whether their index entry is as it was can be told. */
  notKept: Array<Pick<CopyState, "path" | "index">>;
  /** Files that stood in the folder when files were put back, kept in the same copy. */
  replaced: number;
}

/** Whether a positional names a folder, not a run: a run id has no separator and no dot. */
const isDir = (arg: string): boolean =>
  /[./\\]/.test(arg) || (existsSync(resolve(arg)) && statSync(resolve(arg)).isDirectory());

/** The folder and the run id in `unsaved <sub> [run-id] [dir]`, where either may be left out. */
export function parseUnsavedArgs(positional: readonly string[]): { subcommand?: string; runId?: string; dir: string } {
  const [subcommand, first, second] = positional;
  const [runId, dir] = second === undefined && first !== undefined && isDir(first) ? [undefined, first] : [first, second];
  return { subcommand, ...(runId === undefined ? {} : { runId }), dir: dir === undefined ? process.cwd() : resolve(dir) };
}

const refusal = (code: RefusalCode, message: string, advice: string): SavePointRefused =>
  new SavePointRefused(code, message, [], undefined, advice);

/** The copies made in this worktree, those of its other worktrees left out. */
async function copiesHere(dir: string): Promise<CopyList[]> {
  if (!(await readKnownTree(dir)).inRepository) {
    throw new SavePointRefused("no-repository", "This folder is not a git repository, so there are no copies of unsaved files.");
  }
  const here = await worktreeOf(dir).catch((err: unknown) => {
    if (err instanceof UnsavedFilesUncheckedError) throw err;
    const message = `n-dx could not tell which copies of unsaved files are of this folder: ${reasonOf(err)}.`;
    throw new SavePointRefused("failed", message, [], err);
  });
  return (await readCopies(dir)).filter((copy) => isOfWorktree(copy, here));
}

/** The copy a run id names. A later run of a loop has none of its own; its record names the first one. */
async function findCopy(dir: string, copies: readonly CopyList[], runId: string | undefined): Promise<CopyList> {
  if (copies.length === 0) throw new SavePointRefused("not-found", "There is no copy of unsaved files for this folder.");
  if (runId === undefined) {
    if (copies.length === 1) return copies[0]!;
    throw refusal(
      "usage", `There are ${copies.length} copies for this folder. Name the run.`,
      `Runs with a copy: ${copies.map((copy) => copy.run).join(", ")}`,
    );
  }
  const named = copies.find((copy) => copy.run === runId);
  if (named) return named;
  const shared = await loadRun(resolveHenchPaths(dir).henchDir, runId).then((run) => run.unsavedCopy?.run, () => undefined);
  const found = shared === undefined ? undefined : copies.find((copy) => copy.run === shared);
  if (found) return found;
  throw refusal("not-found", `There is no copy of unsaved files for run ${runId}.`, "Run 'hench unsaved list' to see which there are.");
}

const NOT_KEPT = "n-dx kept no copy of it because git ignores it, and can't tell whether it is as it was";
const WORDS = { same: "as it was", changed: "changed", gone: "gone", unknown: NOT_KEPT } as const;

function describeState(state: Omit<CopyState, "kind">): string {
  const staged = state.index === "changed" ? ", and git's index has another entry for it" : "";
  return `  ${state.path}: ${WORDS[state.file]}${staged}`;
}

async function list(dir: string, copies: readonly CopyList[], json: boolean): Promise<void> {
  const reports: UnsavedCopyReport[] = [];
  for (const { run, createdAt, files } of copies) {
    const states = await readCopyStates(dir, files);
    const notKept = states.filter((state) => state.file === "unknown").map(({ path, index }) => ({ path, index }));
    reports.push({
      run, createdAt, files: states.filter((state) => state.file !== "unknown"), notKept, replaced: await countReplaced(dir, run),
    });
  }
  if (json) return result(JSON.stringify({ copies: reports }, null, 2));
  if (reports.length === 0) return result("There is no copy of unsaved files for this folder.");
  for (const report of reports) {
    result(`Run ${report.run}, copied ${report.createdAt}:`);
    for (const state of report.files) result(describeState(state));
    for (const state of report.notKept) result(describeState({ ...state, file: "unknown" }));
    if (report.replaced > 0) result(`  and ${report.replaced} file(s) that stood there when files were put back`);
  }
  result("Put files back: hench unsaved put-back <run-id> [--path=<file>]");
  result("Finished with a copy: hench unsaved done <run-id>");
}

async function putFilesBack(dir: string, copy: CopyList, path: string | undefined, json: boolean): Promise<void> {
  // Git's marks of what is not settled yet would go, and the next commit would settle it unseen.
  const operation = await operationName(dir);
  if (operation) {
    throw refusal(
      "git-busy", `Git is in the middle of a ${operation} in this folder.`, "Finish it or cancel it, then put the files back.",
    );
  }
  const files = path === undefined ? copy.files : copy.files.filter((file) => file.path === path);
  if (files.length === 0) {
    const has = copy.files.map((file) => file.path).join(", ");
    throw refusal("not-found", `The copy for run ${copy.run} has no file ${path}.`, `It has: ${has}`);
  }
  const outcome = await putBack(dir, copy, files);
  if (outcome.failed.length > 0) process.exitCode = 1;
  if (json) return result(JSON.stringify({ run: copy.run, ...outcome }, null, 2));
  for (const file of outcome.putBack) result(`Put back: ${file}`);
  for (const file of outcome.alreadySame) result(`Already as it was: ${file}`);
  for (const { path: file, index } of outcome.notKept) {
    result(`${index === "same" ? "Left alone" : "Put back in git's index only"}: ${file} (${NOT_KEPT})`);
  }
  for (const { path: file, reason } of outcome.failed) result(`Not put back: ${file} (${reason})`);
  if (outcome.newer.length > 0) {
    result("The project moved on since, and may have another version of these. Compare before you commit yours, or the commit undoes it:");
    for (const file of outcome.newer) result(`  ${file}`);
  }
  if (outcome.putBack.length > 0) result("What stood there is kept in the same copy, until you are done with it.");
}

async function done(dir: string, copy: CopyList, flags: Record<string, string>, json: boolean): Promise<void> {
  if (flags.yes !== "true") {
    if (json || !process.stdin.isTTY) throw refusal("needs-yes", "Deleting a copy cannot be undone.", "Pass --yes to delete it.");
    // Of a file git ignores it holds nothing.
    const states = (await readCopyStates(dir, copy.files)).filter((state) => state.file !== "unknown");
    const differ = states.filter((state) => state.file !== "same" || state.index !== "same").length;
    const replaced = await countReplaced(dir, copy.run);
    const also = replaced > 0
      ? ` It also holds ${replaced} file(s) that stood there when files were put back, with any edits made after the build.`
      : "";
    const sure = await askYesNoWithSuspendedSigint(
      `Delete the copy of ${states.length} file(s) for run ${copy.run}? ${differ} of them are not as they were.${also} [y/N] `,
      { defaultYes: false },
    );
    if (!sure) return result("The copy is still there.");
  }
  await removeCopy(dir, copy.run);
  result(json ? JSON.stringify({ run: copy.run, deleted: true }, null, 2) : `Deleted the copy for run ${copy.run}.`);
}

async function act(positional: readonly string[], flags: Record<string, string>, isSetUp: (dir: string) => boolean): Promise<void> {
  const { subcommand, runId, ...parsed } = parseUnsavedArgs(positional);
  // These take their files from stdin, so what follows is the folder whatever it looks like.
  const dir = isSaveSubcommand(subcommand) ? resolve(positional[1] ?? ".") : parsed.dir;
  if (!subcommand) throw refusal("usage", "Missing subcommand.", USAGE);
  if (!(UNSAVED_SUBCOMMANDS as readonly string[]).includes(subcommand)) {
    throw refusal("usage", `Unknown unsaved subcommand: ${subcommand}.`, `Known subcommands: ${UNSAVED_SUBCOMMANDS.join(", ")}`);
  }
  if (!isSetUp(dir)) throw refusal("not-set-up", `n-dx is not set up in ${dir}.`, "Run 'n-dx init' there first.");
  if (isSaveSubcommand(subcommand)) return actOnFiles(subcommand, dir, flags);
  // Read before a build's lock is looked for: a build has its lock before its copy, so
  // no copy listed here belongs to one that starts after the answer.
  const copies = await copiesHere(dir);
  const json = flags.format === "json";
  if (subcommand === "list") {
    await refuseDuringBuild(dir);
    return list(dir, runId === undefined ? copies : [await findCopy(dir, copies, runId)], json);
  }
  // No build may run in this copy of the repository, nor start meanwhile.
  await aloneInFolder(dir, async () => {
    // Another command like this one may have deleted a copy, or added to it, before this one had the folder.
    const known = new Set(copies.map((copy) => copy.run));
    const copy = await findCopy(dir, (await copiesHere(dir)).filter(({ run }) => known.has(run)), runId);
    await (subcommand === "put-back" ? putFilesBack(dir, copy, flags.path, json) : done(dir, copy, flags, json));
  });
}

/** `isSetUp` says whether n-dx is set up in a folder. It is asked here, so that this refusal is an answer like every other. */
export async function cmdUnsaved(
  positional: readonly string[], flags: Record<string, string>, isSetUp: (dir: string) => boolean = () => true,
): Promise<void> {
  try {
    await act(positional, flags, isSetUp);
  } catch (err) {
    const refused = asRefusal(err), { code, message, advice, files } = refused;
    if (flags.format !== "json") {
      const named = files.map((file) => `\n  ${file}`).join("");
      throw Object.assign(new CLIError(`${message}${named}`, advice || undefined), { cause: err });
    }
    process.exitCode = 1;
    const versions = refused instanceof FilesNotSaved ? { versions: refused.versions } : {};
    result(JSON.stringify({ ok: false, code, said: advice ? `${message} ${advice}` : message, files, ...versions }, null, 2));
  }
}

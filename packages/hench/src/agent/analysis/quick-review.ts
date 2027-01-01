/**
 * Quick review: what each reviewer is shown, and how its reply is read.
 *
 * A quick reviewer is one model call with no tools, no project settings and no
 * history, so everything it judges has to be in its prompt: the trial prompt
 * below, the task brief and the diff. New files the run has not committed are
 * added to the diff with their contents, because a reviewer with no tools
 * cannot open them. A symlink is shown as its own text, never its target.
 * Changed test files are named, not shown, as in the trials; so are files that
 * hold, or may hold, changes from before the run, which are not the run's to show,
 * and what git ignored before the run.
 * An over-long diff is cut between files, and the files left out are named.
 *
 * The fix session's prompt and message, and how its answer settles each
 * finding, are here too; the session itself is `runQuickFixSession` in
 * `agent/lifecycle/cli-loop.ts`. So are the prompt, message and diff of the
 * check: one more tool-free reviewer, shown only what the fix changed.
 *
 * The sequencing (starting the reviewers together, settling what they found)
 * is `agent/lifecycle/quick-review-step.ts`.
 *
 * @module hench/agent/analysis/quick-review
 */

import { constants } from "node:fs";
import type { Stats } from "node:fs";
import { lstat, mkdir, open, readFile, readlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { captureRunGitOrigin, type RunGitOrigin } from "../../process/git-origin.js";
import { matchesProjectPath } from "../../store/artifacts.js";
import { isTestFilePath } from "../../tools/cleanup-transformations.js";
import type {
  RunQuickCheckRecord,
  RunQuickFixRecord,
  RunQuickReviewFinding,
  RunQuickReviewRecord,
  RunRecord,
  RunReviewSpend,
} from "../../schema/index.js";
import { REVIEW_REPORT_SUBDIR, REVIEW_SEVERITIES, REVIEW_VERDICTS, parseReviewReport } from "./adversarial-review.js";
import type { ReviewFinding } from "./adversarial-review.js";
import { diffSinceCopies, writePatchSinceCopies } from "./file-copies.js";
import type { FileCopies } from "./file-copies.js";
import { readIgnoredBeforeRun } from "./ignored-before-run.js";
import type { IgnoredBeforeRun } from "./ignored-before-run.js";
import type { IgnoredPaths } from "./ignored-paths.js";
import { readGit } from "./review-repairs.js";

/**
 * The reviewer prompt used in the trials (2026-12-29 to 2026-12-30). The
 * results the step was chosen on depend on this wording: change it only with
 * a reason, and re-run the trial replay after.
 */
export const QUICK_REVIEW_PROMPT = `You are running an adversarial review pass. You are a fresh reviewer: you did not write this change.

Your job is to find what breaks. You are not summarizing the change or confirming it looks reasonable. Treat every completion claim, acceptance criterion and confident comment as an assertion under test.

Two rules keep this pass honest:
1. Every finding needs a concrete failure trigger: specific inputs or state, and the specific wrong output, crash or corruption that results. If you cannot construct one, drop the finding.
2. Before writing a finding down, look for the guard, caller-side check or type that makes your scenario impossible. If you find it, drop the finding.

Work these dimensions: inputs that were not imagined; failure paths, especially an error the caller reads as success; concurrency and ordering, including state that changes between a check and its use; platform differences; contract drift between caller and callee; and each acceptance criterion, one at a time.

A short list of real defects is the goal. Invented findings cost a human triage each. Report only defects in this change or defects it exposes.

Answer with one JSON object and nothing else:
{"findings":[{"title":"the defect, stated as a defect","location":"path or path:function","severity":"critical|high|medium|low","verdict":"must-fix|should-fix|not-worth-fixing","scenario":"concrete trigger -> wrong result","expected":"what the code should do"}],"summary":"what you attacked"}`;

/**
 * Characters of diff the reviewers are shown. Past it, whole files are left
 * out and named. About 50k tokens: the trial diffs fit well inside it.
 */
export const QUICK_REVIEW_DIFF_CHAR_LIMIT = 200_000;

/** Entries git used to ignore that are named; the rest are counted. */
const UNIGNORED_NAMES_SHOWN = 10;

// ── The diff ─────────────────────────────────────────────────────────────

/** One changed file, before the diff is assembled. */
export interface QuickReviewDiffEntry {
  /** Repository-relative path. */
  path: string;
  /** Test files are named, never shown. */
  test: boolean;
  /** The file's diff text; absent when it is too large to show at all. */
  text?: string;
  /** Git listed the file, but its diff could not be told apart from the others'. */
  unread?: boolean;
  /** The file holds, or may hold, changes from before the run: named, never shown. */
  preRun?: boolean;
}

/** What the reviewers are shown of the change. */
export interface QuickReviewDiff {
  /** The diff text: whole files only. */
  diff: string;
  /** Files whose diff is in {@link diff}. */
  files: string[];
  /** Changed test files, named and left out. */
  testFiles: string[];
  /** Files left out because the diff would have run past the limit. */
  omittedFiles: string[];
  /** Files git listed as changed whose diff could not be read. */
  unreadFiles?: string[];
  /** Files that hold, or may hold, changes from before the run, named and left out. */
  preRunFiles?: string[];
  /**
   * Entries git ignored before the run and lists now, named and left out: a
   * folder once, and past {@link UNIGNORED_NAMES_SHOWN} a count of the rest.
   */
  unignored?: string[];
}

/**
 * Put the diff together from whole files, in path order. A file that does not
 * fit in what is left of `limit` is left out and named; later, smaller files
 * may still fit. Nothing is ever cut inside a file.
 */
export function assembleQuickReviewDiff(
  entries: readonly QuickReviewDiffEntry[],
  limit = QUICK_REVIEW_DIFF_CHAR_LIMIT,
): QuickReviewDiff {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const parts: string[] = [];
  const files: string[] = [];
  const testFiles: string[] = [];
  const omittedFiles: string[] = [];
  const unreadFiles: string[] = [];
  const preRunFiles: string[] = [];
  let used = 0;
  for (const entry of sorted) {
    if (entry.preRun) {
      preRunFiles.push(entry.path);
      continue;
    }
    if (entry.test) {
      testFiles.push(entry.path);
      continue;
    }
    if (entry.unread) {
      unreadFiles.push(entry.path);
      continue;
    }
    const text = entry.text?.endsWith("\n") ? entry.text : entry.text !== undefined ? `${entry.text}\n` : undefined;
    if (text === undefined || used + text.length > limit) {
      omittedFiles.push(entry.path);
      continue;
    }
    parts.push(text);
    files.push(entry.path);
    used += text.length;
  }
  return {
    diff: parts.join(""), files, testFiles, omittedFiles,
    ...(unreadFiles.length > 0 ? { unreadFiles } : {}),
    ...(preRunFiles.length > 0 ? { preRunFiles } : {}),
  };
}

/**
 * Options every quick review `git diff` runs with, so the repository's and the
 * user's git settings cannot change what the reviewers see: no colour codes
 * (`color.ui`), no external or text-converting diff tool (`diff.external`,
 * `GIT_EXTERNAL_DIFF`, textconv drivers), paths from the repository root
 * (`diff.relative`), `a/` and `b/` prefixes (`diff.noprefix`,
 * `diff.mnemonicPrefix`), a `diff --git` header for a submodule too
 * (`diff.submodule=log` prints none), and renames found the same way in the
 * listing and the patch.
 */
export const QUICK_REVIEW_GIT_DIFF_ARGS: readonly string[] = [
  "--no-color",
  "--no-ext-diff",
  "--no-textconv",
  "--no-relative",
  "--src-prefix=a/",
  "--dst-prefix=b/",
  "--submodule=short",
  "--find-renames",
];

/**
 * Split `git diff` output into one text per file, at each `diff --git ` line.
 * The file names are not read from it: git quotes a name holding a quote or a
 * control character there, and ends one holding a space with a tab. They come
 * from a NUL-separated listing instead, see {@link pairDiffWithNames}.
 */
export function splitGitDiff(diff: string): string[] {
  const files: string[][] = [];
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) files.push([line]);
    else files.at(-1)?.push(line);
  }
  // The last file carries the output's trailing newline as an empty line.
  return files.map((lines) => lines.join("\n").replace(/\n+$/, "\n"));
}

/**
 * Give each file's diff text its name. `git diff --name-status -z` and the
 * patch list the same files in the same order when run with the same options,
 * so they pair by position. When the counts differ, no text can be trusted to
 * belong to a name: every file is marked unread rather than shown under the
 * wrong one.
 */
export function pairDiffWithNames(texts: readonly string[], names: readonly string[]): QuickReviewDiffEntry[] {
  const paired = texts.length === names.length;
  return names.map((path, index) => {
    const test = isTestFilePath(path);
    if (test) return { path, test };
    return paired ? { path, test, text: texts[index] } : { path, test, unread: true };
  });
}

/**
 * Read `git diff --name-status -z`: a status, then one path, or two (source,
 * target) for a rename or copy. `path` is the name the patch is listed under;
 * `added` marks a new file git did not pair with an old name.
 */
export function parseNameStatus(output: string): Array<{ path: string; from?: string; added?: boolean }> {
  const fields = output.split("\0");
  const files: Array<{ path: string; from?: string; added?: boolean }> = [];
  for (let i = 0; i + 1 < fields.length;) {
    if (/^[RC]/.test(fields[i]!)) {
      files.push({ from: fields[i + 1]!, path: fields[i + 2]! });
      i += 3;
    } else {
      files.push({ path: fields[i + 1]!, ...(fields[i] === "A" ? { added: true } : {}) });
      i += 2;
    }
  }
  return files;
}

/** A new file shown as a diff against nothing, so it reads like the rest. */
function newFileDiff(path: string, content: string): string {
  const lines = content.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return [
    `diff --git a/${path} b/${path}`,
    "new file (not committed yet)",
    "--- /dev/null",
    `+++ b/${path}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
    "",
  ].join("\n");
}

/** A new symlink as git shows one: the link's own text, never its target's. */
function newLinkDiff(path: string, target: string): string {
  return [
    `diff --git a/${path} b/${path}`,
    "new file mode 120000 (symbolic link, not committed yet)",
    "--- /dev/null",
    `+++ b/${path}`,
    "@@ -0,0 +1 @@",
    `+${target}`,
    "\\ No newline at end of file",
    "",
  ].join("\n");
}

/** The tree as it was before the run, from {@link readQuickReviewBaseline}. */
export interface QuickReviewBaseline {
  /** Untracked files from before the run: the operator's, not the change. */
  baselineUntracked: readonly string[];
  /**
   * Every path that held changes before the run, both names of a rename.
   * Their contents are left out even when the run changed them too: the two
   * cannot be told apart.
   */
  baselineDirty: readonly string[];
  /** Those of both lists that were on disk when the run started, from {@link pathsOnDisk}. */
  baselineOnDisk: readonly string[];
  /** What git ignored. */
  ignored: IgnoredPaths;
  /** The checkout the run started in: after a move the diff is another branch's. */
  origin: RunGitOrigin;
}

export interface CollectQuickReviewDiffOptions extends Partial<QuickReviewBaseline> {
  /** hench's and rex's own records: never the change under review. */
  bookkeepingPaths: readonly string[];
  limit?: number;
}

/**
 * Read all quick review needs to know about the tree before the run: the whole
 * repository, which `git status` lists whatever folder it runs in. Every read is checked: a list that failed to arrive looks like a clean tree, and
 * the operator's own files would then be shown as the run's.
 *
 * @param ignoredBefore The run's own read of what git ignores, when it has one.
 * @returns `unavailable`, with the reason, when any part could not be read.
 */
export async function readQuickReviewBaseline(
  projectDir: string,
  ignoredBefore?: IgnoredBeforeRun,
): Promise<{ baseline: QuickReviewBaseline } | { unavailable: string }> {
  try {
    const origin = captureRunGitOrigin(projectDir);
    if (!origin.worktreeRoot || !origin.startHead) throw new Error("git could not say which commit is checked out");
    // Without rename detection a rename is a deletion and a new file, so both of its names are listed.
    const status = await readGit(projectDir, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"]);
    const entries = status.split("\0").filter(Boolean);
    const baselineDirty = entries.map((entry) => entry.slice(3));
    const ignored = ignoredBefore ?? await readIgnoredBeforeRun(projectDir);
    if (!ignored || "unavailable" in ignored) throw new Error(ignored?.unavailable ?? "git could not list what it ignores");
    return {
      baseline: {
        baselineDirty,
        baselineUntracked: entries.filter((entry) => entry.startsWith("?? ")).map((entry) => entry.slice(3)),
        baselineOnDisk: await pathsOnDisk(projectDir, baselineDirty),
        ignored,
        origin,
      },
    };
  } catch (err) {
    return { unavailable: (err as Error).message };
  }
}

/** The first names, then a count of the rest. */
function shortenUnignored(entries: readonly string[]): string[] {
  const rest = entries.length - UNIGNORED_NAMES_SHOWN;
  return rest > 0
    ? [...entries.slice(0, UNIGNORED_NAMES_SHOWN), `and ${rest} more that git ignored before the run`]
    : [...entries];
}

/** The repository-relative `paths` that are on disk now; a link counts, whatever it points to. Throws when git or a check fails. */
export async function pathsOnDisk(projectDir: string, paths: readonly string[]): Promise<string[]> {
  if (paths.length === 0) return [];
  const root = (await readGit(projectDir, ["rev-parse", "--show-toplevel"])).trim();
  const found = await Promise.all(paths.map((path) => isOnDisk(join(root, path))));
  return paths.filter((_, index) => found[index]);
}

async function isOnDisk(abs: string): Promise<boolean> {
  try {
    await lstat(abs);
    return true;
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    // Any other error says neither that the path is there nor that it is gone.
    throw err;
  }
}

/**
 * Collect the change against `base` (the commit the run started at, else
 * `HEAD`): tracked files from `git diff`, and the run's untracked files with
 * their contents, anywhere in the repository, also when the project is a
 * folder in it. Files that held changes before the run are named when git
 * tracks them and left out in silence when they were untracked.
 *
 * When one of them was on disk at the start and is gone now, any file the run
 * added may be that one moved, so all of those are named and none is shown.
 * A file the task copies is not covered: its source stays where it was.
 *
 * A path git ignored before the run is named and never shown, committed by the
 * run or not, also after the run moved it, wrote it again or copied it
 * unchanged (`moved-ignored-files.ts`); a file the run added to a folder git
 * ignored is shown, and so is one its build copied there. Not recognised, and
 * so shown: a copy under another name or with other bytes, a moved file then
 * written again with other bytes or too large to have been read, and a file
 * out of a folder that is covered as a whole.
 *
 * @throws when git fails or a file cannot be read, so the caller can name why
 * the reviewers saw nothing: part of a change must not pass for all of it.
 */
export async function collectQuickReviewDiff(
  projectDir: string,
  base: string | undefined,
  opts: CollectQuickReviewDiffOptions,
): Promise<QuickReviewDiff> {
  const limit = opts.limit ?? QUICK_REVIEW_DIFF_CHAR_LIMIT;
  // The whole repository, as `stageRunWork` commits and the baseline's `git status` lists.
  // The bookkeeping paths are relative to the project, so only its own are left out;
  // the names git prints are relative to the repository.
  const wholeRepo = ":(top)";
  const exclude = opts.bookkeepingPaths.map((path) => `:(exclude)${path.replace(/\/$/, "")}`);
  const diffArgs = (...extra: string[]) =>
    ["-c", "core.quotePath=false", "diff", ...QUICK_REVIEW_GIT_DIFF_ARGS, ...extra, base ?? "HEAD", "--", wholeRepo, ...exclude];
  // Checked reads only: `repoRelativePrefix` and `listUntrackedPaths` read a failed git as an empty answer.
  const [top, prefix, diff, nameStatus, others] = await Promise.all([
    readGit(projectDir, ["rev-parse", "--show-toplevel"]),
    readGit(projectDir, ["rev-parse", "--show-prefix"]),
    readGit(projectDir, diffArgs()),
    readGit(projectDir, diffArgs("--name-status", "-z")),
    readGit(projectDir, ["ls-files", "--others", "--exclude-standard", "--full-name", "-z", "--", wholeRepo]),
  ]);
  const root = top.trim();
  const repoPrefix = prefix.replace(/\r?\n$/, "");
  const untracked = others.split("\0").filter(Boolean);
  const baseline = new Set(opts.baselineUntracked ?? []);
  // A nested repository is `dir/` while untracked and `dir` once added.
  const bare = (path: string): string => path.replace(/\/$/, "");
  const preRun = new Set([...(opts.baselineDirty ?? []), ...baseline].map(bare));

  // hench's and rex's own files come and go during a run; they are nobody's edits.
  const onDiskAtStart = (opts.baselineOnDisk ?? [])
    .filter((path) => !matchesProjectPath(path, opts.bookkeepingPaths, repoPrefix));
  const someGone = (await pathsOnDisk(projectDir, onDiskAtStart)).length < onDiskAtStart.length;
  // Where case does not count, a file renamed only in case is still found under its old name.
  const fold = (path: string): string => bare(path).toLowerCase();
  const foldedAtStart = new Set(onDiskAtStart.map(fold));
  const mayBeMoved = (path: string): boolean => someGone || foldedAtStart.has(fold(path));

  const wasIgnored = (path: string): boolean => opts.ignored?.wasIgnored(path) ?? false;

  const changed = parseNameStatus(nameStatus);
  const entries = pairDiffWithNames(splitGitDiff(diff), changed.map((file) => file.path)).map((entry, index) => {
    // A file the run moved carries its earlier edits to the new name.
    const { path, from, added } = changed[index]!;
    return preRun.has(path) || (from !== undefined && preRun.has(from)) || (added && mayBeMoved(path))
      ? { path, test: entry.test, preRun: true }
      : entry;
  }).filter((entry) => !wasIgnored(entry.path));
  const listed = new Set(changed.map((file) => file.path));
  const candidates = untracked.filter((path) =>
    !baseline.has(path) && !matchesProjectPath(path, opts.bookkeepingPaths, repoPrefix));
  const unignored = opts.ignored?.name([...listed, ...candidates]) ?? [];
  for (const path of candidates) {
    if (wasIgnored(path)) continue;
    if (preRun.has(bare(path))) {
      // Tracked before the run, untracked now (`git rm --cached`).
      if (!listed.has(path)) entries.push({ path, test: isTestFilePath(path), preRun: true });
      continue;
    }
    if (mayBeMoved(path)) {
      entries.push({ path, test: isTestFilePath(path), preRun: true });
      continue;
    }
    if (isTestFilePath(path)) {
      entries.push({ path, test: true });
      continue;
    }
    entries.push({ path, test: false, text: await untrackedFileDiff(join(root, path), path, limit) });
  }
  return {
    ...assembleQuickReviewDiff(entries, limit),
    ...(unignored.length > 0 ? { unignored: shortenUnignored(unignored) } : {}),
  };
}

/**
 * How an untracked file is opened: never through a link, and never waiting for
 * a writer, in case a link or a pipe takes its place after it was checked.
 * Windows has neither flag.
 */
const UNTRACKED_OPEN_FLAGS =
  constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

/**
 * The diff for one untracked entry, or undefined when it is too large to show.
 * Only a regular file is ever read. Throws when the entry cannot be read.
 *
 * @param check - test seam: what the path is, before it is opened.
 */
export async function untrackedFileDiff(
  abs: string,
  path: string,
  limit: number,
  check: (abs: string) => Promise<Stats> = lstat,
): Promise<string | undefined> {
  const leftOut = (kind: string): string =>
    `diff --git a/${path} b/${path}\nnew ${kind} (not committed yet), contents left out\n`;
  if (path.endsWith("/")) return leftOut("nested git repository");
  const entry = await check(abs);
  if (entry.isSymbolicLink()) return newLinkDiff(path, await readlink(abs));
  if (!entry.isFile()) return leftOut("special file");
  const handle = await open(abs, UNTRACKED_OPEN_FLAGS);
  try {
    const opened = await handle.stat();
    if (!opened.isFile()) return leftOut("special file");
    if (opened.size > limit) return undefined;
    const bytes = await handle.readFile();
    return bytes.includes(0) ? leftOut("binary file") : newFileDiff(path, bytes.toString("utf-8"));
  } finally {
    await handle.close();
  }
}

// ── The prompt ───────────────────────────────────────────────────────────

export interface QuickReviewMessageInput {
  taskTitle: string;
  /** The task's description and acceptance criteria. */
  taskBrief: string;
  /** What the diff is against, for the heading. */
  base?: string;
  scope: QuickReviewDiff;
}

/**
 * The message one reviewer gets: the task and the diff. The trial prompt is
 * not in it; the call adds it (`quick-reviewer-call.ts`). Every reviewer gets
 * the same text, and none of it is about the others.
 */
export function buildQuickReviewMessage(input: QuickReviewMessageInput): string {
  const { scope } = input;
  const parts = [
    `## Task: ${input.taskTitle}`,
    "",
    input.taskBrief.trim() || "(no description)",
    "",
    `## The change${input.base ? ` (diff against ${input.base.slice(0, 12)})` : ""}`,
  ];
  if (scope.testFiles.length > 0) {
    parts.push("", "Changed test files (contents left out):", ...scope.testFiles.map((p) => `- ${p}`));
  }
  parts.push(...omittedFileLines(scope));
  if (scope.unreadFiles?.length) {
    parts.push(
      "",
      "Changed files whose diff could not be read (you cannot see them; do not guess at their contents):",
      ...scope.unreadFiles.map((p) => `- ${p}`),
    );
  }
  if (scope.preRunFiles?.length) {
    parts.push(
      "",
      "Changed files that may hold changes from before the run, so their contents are left out (you cannot see them; do not guess at their contents):",
      ...scope.preRunFiles.map((p) => `- ${p}`),
    );
  }
  if (scope.unignored?.length) {
    parts.push(
      "",
      "Entries git ignored before the run and shows now, contents left out (you cannot see them; do not guess at their contents). Taking the ignore rule out may itself be a mistake:",
      ...scope.unignored.map((p) => `- ${p}`),
    );
  }
  parts.push("", scope.diff.trim() || "(no changes to show)");
  return `${parts.join("\n")}\n`;
}

/** Names the files left out of an over-long diff; empty when none was. */
function omittedFileLines(scope: QuickReviewDiff): string[] {
  if (scope.omittedFiles.length === 0) return [];
  return [
    "",
    "Changed files left out because the diff is too long (you cannot see them; do not guess at their contents):",
    ...scope.omittedFiles.map((p) => `- ${p}`),
  ];
}

// ── The reply ────────────────────────────────────────────────────────────

/**
 * The JSON object in a reply: the whole reply, a fenced block, or the span
 * from the first `{` to the last `}`. Null when none of them parses.
 */
export function extractReplyJson(text: string): string | null {
  const candidates: string[] = [text.trim()];
  const fence = /```(?:json)?\s*\n([\s\S]*?)\n```/.exec(text);
  if (fence) candidates.push(fence[1].trim());
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first !== -1 && last > first) candidates.push(text.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return candidate;
    } catch {
      // Not this candidate; try the next.
    }
  }
  return null;
}

/** A must-fix or should-fix finding's reason until the fix session settles it. */
export const QUICK_REVIEW_DEFERRED_REASON = "no fix session settled it";

/** A settled finding before the step numbers it. */
export type UnnumberedQuickFinding = Omit<RunQuickReviewFinding, "id">;

/**
 * Read one reviewer's reply into findings with the outcome hench gives them.
 * The reply has no `action`, so the parser's reading of it is discarded:
 * must-fix and should-fix findings are deferred, the rest dropped.
 *
 * `reviewer` is left out for the check of the fix, which is not one of them.
 *
 * @returns null when the reply holds no usable report.
 */
export function readQuickReviewReply(text: string, reviewer?: number): UnnumberedQuickFinding[] | null {
  const json = extractReplyJson(text);
  // parseReviewReport skips entries that are not objects, which here would
  // turn a finding hench cannot read into a clean review.
  if (json !== null && hasMalformedFinding(json)) return null;
  const report = json === null ? null : parseReviewReport(json);
  if (!report) return null;
  return report.findings.map((f) => settleQuickFinding(f, reviewer));
}

/** True when a `findings` entry is not an object with a title or a scenario. */
function hasMalformedFinding(json: string): boolean {
  const { findings } = JSON.parse(json) as { findings?: unknown };
  const hasText = (value: unknown): boolean => typeof value === "string" && value.trim() !== "";
  return Array.isArray(findings) && findings.some((entry: { title?: unknown; scenario?: unknown } | null) =>
    !hasText(entry?.title) && !hasText(entry?.scenario));
}

/** Why {@link readQuickReviewReply} refused a reply, for the failure line. */
export function describeUnusableReply(text: string): string {
  const json = extractReplyJson(text);
  return json !== null && hasMalformedFinding(json)
    ? "the reply held no usable report (an entry of findings was malformed: each needs a title or a scenario)"
    : "the reply held no usable report (expected one JSON object with a findings array)";
}

function settleQuickFinding(f: ReviewFinding, reviewer: number | undefined): UnnumberedQuickFinding {
  const report = isQuickFixable(f);
  return {
    ...(reviewer !== undefined ? { reviewer } : {}),
    title: f.title,
    ...(f.location ? { location: f.location } : {}),
    severity: f.severity,
    verdict: f.verdict,
    scenario: f.scenario,
    ...(f.expected ? { expected: f.expected } : {}),
    outcome: report ? "deferred" : "dropped",
    reason: report ? QUICK_REVIEW_DEFERRED_REASON : `the reviewer judged it ${f.verdict}`,
  };
}

/** True for the findings the fix session is given: must-fix and should-fix. */
export function isQuickFixable(f: Pick<RunQuickReviewFinding, "verdict">): boolean {
  return f.verdict === "must-fix" || f.verdict === "should-fix";
}

/** Give the findings their `q` ids, in order, after the `already` numbered. */
export function numberQuickFindings(findings: readonly UnnumberedQuickFinding[], already = 0): RunQuickReviewFinding[] {
  return findings.map((f, index) => ({ id: `q${already + index + 1}`, ...f }));
}

/** The file part of a finding's location: what comes before `:`, trimmed. */
function locationFile(location: string | undefined): string | undefined {
  const file = location?.split(":")[0]?.trim();
  return file || undefined;
}

function countDistinct(pairs: ReadonlyArray<[string, number]>): Record<string, number> {
  const seen = new Map<string, Set<number>>();
  for (const [key, reviewer] of pairs) {
    const set = seen.get(key) ?? new Set<number>();
    set.add(reviewer);
    seen.set(key, set);
  }
  return Object.fromEntries([...seen].map(([key, set]) => [key, set.size]));
}

/**
 * How many distinct reviewers reported a finding in each file, and with each
 * title. Titles are compared trimmed and in lower case; any other rewording
 * counts as a different title.
 */
export function countQuickReviewers(findings: readonly UnnumberedQuickFinding[]): {
  byFile: Record<string, number>;
  byTitle: Record<string, number>;
} {
  const byFile: Array<[string, number]> = [];
  const byTitle: Array<[string, number]> = [];
  for (const f of findings) {
    if (f.reviewer === undefined) continue;
    const file = locationFile(f.location);
    if (file) byFile.push([file, f.reviewer]);
    const title = f.title.trim().toLowerCase();
    if (title) byTitle.push([title, f.reviewer]);
  }
  return { byFile: countDistinct(byFile), byTitle: countDistinct(byTitle) };
}

// ── The fix ──────────────────────────────────────────────────────────────

/**
 * The fix session's system prompt: the trials' fixer prompt (2026-12-29 to
 * 2026-12-30), plus `sameAs`, which says which findings repeat an earlier one.
 * As in the trials, the session has no shell: hench runs the validation after
 * it, and commits what it changed.
 */
export const QUICK_FIX_PROMPT = `You are the engineer who wrote this change. Reviewers sent you findings. Fix the ones that are right.

For each finding, first read the code it names and decide whether the problem is real. Skip a finding that is wrong or that describes intended behaviour, and say why. For a real one, make the smallest correct fix, in the style of the surrounding code. Fix the cause, not the symptom. Do not refactor, rename or tidy anything else. When two findings describe the same problem, fix it once and give the later one the number of the earlier one as "sameAs".

You can read, search and edit files in the current folder. You cannot run commands. Do not edit files git ignores. Do not add new test files; change an existing test only when a correct fix makes its expectation wrong. Never leave the code in a state that would not compile.

When done, answer with one JSON object and nothing else:
{"results":[{"n":<finding number>,"action":"fixed"|"skipped","reason":"<one sentence>","sameAs":<number of the earlier finding this one repeats; leave out when it repeats none>}]}`;

/**
 * Why no fix session starts on a tree that held changes outside the PRD
 * before the run (`--allow-dirty`): its edits are read from snapshots of the
 * tree, and they could land in the operator's own changed files.
 */
export const QUICK_FIX_PRE_RUN_WORK =
  "the tree held changes from before the run (--allow-dirty), and the fix must not mix with them";

/** The fix session's tools, as in the trials: it reads, searches and edits, and runs nothing. */
export const QUICK_FIX_TOOLS: readonly string[] = ["Read", "Edit", "Grep", "Glob"];

/**
 * The fix session's message: only the findings, numbered from 1 in the order
 * given. Findings from different reviewers are listed apart even when they
 * look alike; the session fixes a shared problem once.
 */
export function buildQuickFixMessage(findings: readonly RunQuickReviewFinding[]): string {
  return `${findings.map((f, index) => findingLines(f, index).join("\n")).join("\n\n")}\n`;
}

/** One finding as the fix session and the check read it. */
function findingLines(f: RunQuickReviewFinding, index: number): string[] {
  return [
    `${index + 1}. [${f.severity}/${f.verdict}] ${f.title}`,
    ...(f.location ? [`   Location: ${f.location}`] : []),
    `   Scenario: ${f.scenario}`,
    ...(f.expected ? [`   Expected: ${f.expected}`] : []),
  ];
}

/**
 * The repair after a failed validation: the fix session resumed with the
 * failing output and nothing else.
 */
export function buildQuickRepairMessage(failure: string): string {
  return `The task's validation failed after your fix:\n\n${failure.trim()}\n\n` +
    "Fix your change so it passes. Answer as before, with one JSON object: what became of each finding now.\n";
}

/**
 * The repair after a failed check: the fix session resumed with the check's
 * must-fix findings and nothing else, numbered from 1 again.
 */
export function buildQuickCheckRepairMessage(findings: readonly RunQuickReviewFinding[]): string {
  return `A reviewer checked your fix and found:\n\n${buildQuickFixMessage(findings)}\n` +
    "Fix your change so these are gone. Answer as before, with one JSON object, using the numbers above.\n";
}

/** Files an ignore rule used to hide, for a message: how many, and the first ten. */
export function formatExposedFiles(files: readonly string[]): string {
  const more = files.length > 10 ? ` and ${files.length - 10} more` : "";
  return `${files.length} file(s): ${files.slice(0, 10).join(", ")}${more}`;
}

/** One result from the fix session's answer. */
export interface QuickFixResult {
  action: "fixed" | "skipped";
  /** Absent when the session gave none: a skip without one drops nothing. */
  reason?: string;
  /** Number of the earlier finding this one repeats. */
  sameAs?: number;
}

/**
 * Read the fix session's answer into its results by finding number. An entry
 * with no whole-number `n` or an unknown `action` is left out, so its finding
 * reads as one the answer did not cover. The first entry for a number wins. A
 * `sameAs` that is not an earlier finding's number is ignored.
 *
 * @returns null when the text holds no object with a `results` array.
 */
export function readQuickFixAnswer(text: string): Map<number, QuickFixResult> | null {
  const json = extractReplyJson(text);
  if (json === null) return null;
  const results = (JSON.parse(json) as { results?: unknown }).results;
  if (!Array.isArray(results)) return null;
  const answer = new Map<number, QuickFixResult>();
  for (const entry of results) {
    if (!entry || typeof entry !== "object") continue;
    const { n, action, reason, sameAs } = entry as { n?: unknown; action?: unknown; reason?: unknown; sameAs?: unknown };
    if (typeof n !== "number" || !Number.isInteger(n) || answer.has(n)) continue;
    if (action !== "fixed" && action !== "skipped") continue;
    const repeats = typeof sameAs === "number" && Number.isInteger(sameAs) && sameAs >= 1 && sameAs < n;
    answer.set(n, {
      action,
      ...(typeof reason === "string" && reason.trim() ? { reason: reason.trim() } : {}),
      ...(repeats ? { sameAs } : {}),
    });
  }
  return answer;
}

export interface SettleQuickFixInput {
  /** The findings given to the session, in the order it numbered them. */
  given: readonly RunQuickReviewFinding[];
  /** The session's answer, or null when it could not be read. */
  answer: Map<number, QuickFixResult> | null;
  /** Why the answer could not be read, when it could not. */
  unreadable?: string;
  /** Files the session changed. */
  changedFiles: readonly string[];
  /**
   * The answer settles findings an earlier one already settled: leave a
   * finding it does not cover as it was, and every `sameAs` as first said.
   */
  resettle?: boolean;
}

/**
 * Settle each given finding from the session's answer: fixed, dropped with
 * the session's reason, or deferred when the answer cannot vouch for it. A
 * "fixed" with no file changed is not believed.
 */
export function settleQuickFix(input: SettleQuickFixInput): void {
  input.given.forEach((f, index) => {
    if (input.answer === null) {
      f.outcome = "deferred";
      f.reason = `the fix session's answer could not be read${input.unreadable ? `: ${input.unreadable}` : ""}`;
      return;
    }
    const result = input.answer.get(index + 1);
    if (!result && input.resettle) return;
    if (result?.sameAs !== undefined && !input.resettle) {
      // Findings settle in order, so the earlier one already names the first of its chain.
      const earlier = input.given[result.sameAs - 1];
      if (earlier) f.sameAs = earlier.sameAs ?? earlier.id;
    }
    if (!result) {
      f.outcome = "deferred";
      f.reason = "the fix session's answer left it out";
    } else if (result.action === "skipped" && !result.reason) {
      // Dropping a finding takes the session's reason; without one, nobody ruled on it.
      f.outcome = "deferred";
      f.reason = "the fix session skipped it without giving a reason";
    } else if (result.action === "skipped") {
      f.outcome = "dropped";
      f.reason = `the fix session skipped it: ${result.reason}`;
    } else if (input.changedFiles.length === 0) {
      f.outcome = "deferred";
      f.reason = `the fix session said it fixed it, but changed no file${result.reason ? `: ${result.reason}` : ""}`;
    } else {
      f.outcome = "fixed";
      f.reason = result.reason ?? "fixed (the fix session gave no reason)";
    }
  });
}

// ── The check of the fix ─────────────────────────────────────────────────

/**
 * The check's system prompt. It was not in the trials: it is the reviewer
 * prompt with another job, and the trial replay measures it.
 */
export const QUICK_CHECK_PROMPT = `You are checking a fix. You are a fresh reviewer: you wrote neither the fix nor the change it repairs.

Reviewers reported findings on a change, and a fix session was asked to fix the ones that are right. You are shown the task, those findings with what became of each, and the diff of the fix alone. The rest of the change is not shown.

Your job is to answer two questions. Is each finding the fix session says it fixed really fixed? Did the fix break anything? You are not summarizing the fix or confirming it looks reasonable. Treat every claim that something is fixed as an assertion under test.

Three rules keep this pass honest:
1. Every finding needs a concrete failure trigger: specific inputs or state, and the specific wrong output, crash or corruption that results. If you cannot construct one, drop the finding.
2. Before writing a finding down, look for the guard, caller-side check or type that makes your scenario impossible. If you find it, drop the finding.
3. Report only what the fix got wrong. A finding the fix session skipped is not a defect of the fix, and neither is a problem the change already had. Do not guess at code you are not shown.

Use the verdict must-fix when the fix should not be kept as it is: it breaks something, or a must-fix finding it claims is fixed still happens. A list with no findings is the right answer for a good fix.

Answer with one JSON object and nothing else:
{"findings":[{"title":"the defect, stated as a defect","location":"path or path:function","severity":"critical|high|medium|low","verdict":"must-fix|should-fix|not-worth-fixing","scenario":"concrete trigger -> wrong result","expected":"what the code should do"}],"summary":"what you checked"}`;

/**
 * The fix's own diff: from the copies taken before it to the tree now, for the
 * files it and its repair touched. Not a diff against HEAD, which would also
 * show the task's uncommitted work. Test files are shown, unlike to the first
 * reviewers: a fix that changed a test's expectation is what a check is for.
 */
export async function collectQuickFixDiff(
  copies: FileCopies,
  paths: readonly string[],
  limit = QUICK_REVIEW_DIFF_CHAR_LIMIT,
): Promise<QuickReviewDiff> {
  const changed = await diffSinceCopies(copies, paths, QUICK_REVIEW_GIT_DIFF_ARGS);
  return assembleQuickReviewDiff(changed.map((entry) => ({ ...entry, test: false })), limit);
}

export interface QuickCheckMessageInput {
  taskTitle: string;
  /** The task's description and acceptance criteria. */
  taskBrief: string;
  /** What the fix session was asked to handle, already settled from its answers. */
  findings: readonly RunQuickReviewFinding[];
  /** The fix's own diff. */
  scope: QuickReviewDiff;
}

/** The message the check gets: the task, the findings with what became of each, and the fix's diff. */
export function buildQuickCheckMessage(input: QuickCheckMessageInput): string {
  const findings = input.findings.map((f, index) => [
    ...findingLines(f, index),
    `   Result: ${f.outcome === "fixed" ? "the fix session says it fixed it" : f.reason}`,
  ].join("\n"));
  return `${[
    `## Task: ${input.taskTitle}`,
    "",
    input.taskBrief.trim() || "(no description)",
    "",
    "## The findings the fix was asked to handle",
    "",
    findings.join("\n\n"),
    "",
    "## The fix (its own diff, not the whole change)",
    ...omittedFileLines(input.scope),
    "",
    input.scope.diff.trim(),
  ].join("\n")}\n`;
}

// ── The report file ──────────────────────────────────────────────────────

/** `.hench/reviews/<run-id>-quick.json`, beside the review pass's reports. */
export function quickReviewReportPath(henchDir: string, runId: string): string {
  return join(henchDir, REVIEW_REPORT_SUBDIR, `${runId}-quick.json`);
}

/** What `.hench/reviews/<run-id>-quick.json` holds. */
export interface QuickReviewReport {
  runId: string;
  taskId?: string;
  model: string;
  findings: RunQuickReviewFinding[];
}

/** Write the step's findings in full. Returns the path written. */
export async function writeQuickReviewReport(henchDir: string, report: QuickReviewReport): Promise<string> {
  const path = quickReviewReportPath(henchDir, report.runId);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, "utf-8");
  return path;
}

/** Whose reply it is: the nth first reviewer, or the nth check of the fix. */
export type QuickReplySource = `reviewer-${number}` | `check-${number}`;

/** `.hench/reviews/<run-id>-quick-<source>.txt`: a reply that held no usable report. */
export function quickReviewReplyPath(henchDir: string, runId: string, source: QuickReplySource): string {
  return join(henchDir, REVIEW_REPORT_SUBDIR, `${runId}-quick-${source}.txt`);
}

/** Save an unusable reply as it came. Returns the path written. */
export async function writeQuickReviewReply(henchDir: string, runId: string, source: QuickReplySource, text: string): Promise<string> {
  const path = quickReviewReplyPath(henchDir, runId, source);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text, "utf-8");
  return path;
}

/**
 * Save what an undo is about to take out to `.hench/reviews/<run-id>-quick-undone.patch`:
 * the diff of `paths` from before the fix to the tree now, any edit made since included.
 *
 * @returns the path, or undefined when the files are as they were before the fix.
 */
export async function writeQuickUndonePatch(
  henchDir: string,
  runId: string,
  copies: FileCopies,
  paths: readonly string[],
): Promise<string | undefined> {
  const path = join(henchDir, REVIEW_REPORT_SUBDIR, `${runId}-quick-undone.patch`);
  return (await writePatchSinceCopies(copies, paths, QUICK_REVIEW_GIT_DIFF_ARGS, path)) ? path : undefined;
}

/** Read a quick review report, or say why it cannot be read. */
export async function readQuickReviewReport(
  path: string,
): Promise<{ ok: true; report: QuickReviewReport } | { ok: false; detail: string }> {
  let raw: string;
  try {
    raw = await readFile(path, "utf-8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? (err as Error).message;
    return { ok: false, detail: `No quick review report at ${path} (${code}).` };
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    return { ok: false, detail: `The quick review report at ${path} is not JSON: ${(err as Error).message}.` };
  }
  if (!data || typeof data !== "object" || !Array.isArray((data as { findings?: unknown }).findings)) {
    return { ok: false, detail: `The quick review report at ${path} has no findings array.` };
  }
  return { ok: true, report: data as QuickReviewReport };
}

// ── Output ───────────────────────────────────────────────────────────────

/**
 * The findings grouped by problem: each `sameAs` with the finding it names, in
 * the order the problems were first reported. One naming no earlier finding
 * reads as absent.
 */
function groupQuickProblems(findings: readonly RunQuickReviewFinding[]): RunQuickReviewFinding[][] {
  const problems: RunQuickReviewFinding[][] = [];
  const byId = new Map<string, RunQuickReviewFinding[]>();
  for (const f of findings) {
    let problem = f.sameAs === undefined ? undefined : byId.get(f.sameAs);
    if (problem) {
      problem.push(f);
    } else {
      problem = [f];
      problems.push(problem);
    }
    byId.set(f.id, problem);
  }
  return problems;
}

/** A deferred finding, with the ids of the other deferred ones reporting the same problem. */
export type DeferredQuickProblem = RunQuickReviewFinding & { repeats?: string[] };

/**
 * The worst severity first, then the strongest verdict; findings rated alike
 * keep their order. A value this build does not know comes last.
 */
function byRating(a: RunQuickReviewFinding, b: RunQuickReviewFinding): number {
  const rank = (order: readonly string[], value: string) => order.includes(value) ? order.indexOf(value) : order.length;
  return rank(REVIEW_SEVERITIES, a.severity) - rank(REVIEW_SEVERITIES, b.severity)
    || rank(REVIEW_VERDICTS, a.verdict) - rank(REVIEW_VERDICTS, b.verdict);
}

/** The problems with a deferred finding, each once, as the worst rated such finding. */
export function deferredQuickProblems(findings: readonly RunQuickReviewFinding[]): DeferredQuickProblem[] {
  return groupQuickProblems(findings).flatMap((problem) => {
    const deferred = problem.filter((f) => f.outcome === "deferred");
    const [worst] = [...deferred].sort(byRating);
    if (!worst) return [];
    const repeats = deferred.filter((f) => f !== worst).map((f) => f.id);
    return [{ ...worst, ...(repeats.length > 0 ? { repeats } : {}) }];
  });
}

/** `N finding(s)`, or `P problem(s) in N finding(s)` when some repeat. */
function problemCount(findings: readonly RunQuickReviewFinding[]): string {
  const problems = groupQuickProblems(findings).length;
  return problems === findings.length
    ? `${findings.length} finding(s)`
    : `${problems} problem(s) in ${findings.length} finding(s)`;
}

/**
 * Problems per outcome. A problem whose findings differ counts as deferred
 * when any is, since `hench review pending` lists it, then as fixed.
 */
function countOutcomes(record: RunQuickReviewRecord): { fixed: number; deferred: number; dropped: number } {
  const outcomes = groupQuickProblems(record.findings).map((problem) =>
    (["deferred", "fixed"] as const).find((o) => problem.some((f) => f.outcome === o)) ?? "dropped");
  const count = (outcome: string) => outcomes.filter((o) => o === outcome).length;
  return { fixed: count("fixed"), deferred: count("deferred"), dropped: count("dropped") };
}

function outcomeCounts(record: RunQuickReviewRecord): string {
  const { fixed, deferred, dropped } = countOutcomes(record);
  return `${fixed} fixed, ${deferred} deferred, ${dropped} dropped`;
}

/** A fix the run stopped on without undoing it, or that was undone but left git showing files it ignored. */
type HeldQuickFix = RunQuickFixRecord & Required<Pick<RunQuickFixRecord, "held">>;

/** Where to look for a fix that was not undone: a Codex session can stage and commit. */
export const HELD_QUICK_FIX_PLACES = "Look for the fix in the last commit, the index and the working tree";

/**
 * The run's quick review fix when it is held. Hench then commits none of its
 * files and does not complete the task. A commit the fix session made stays.
 */
export function heldQuickFix(run: Pick<RunRecord, "quickReview">): HeldQuickFix | undefined {
  const fix = run.quickReview?.fix;
  return fix?.held ? { ...fix, held: fix.held } : undefined;
}

/** `run.error` for a held fix: why, which files, where the patch is, and what to do. */
export function formatHeldQuickFixRefusal(fix: HeldQuickFix): string {
  const reason = fix.held.reason.replace(/\s+/g, " ");
  const why = `The quick review fix ${reason.length > 300 ? `${reason.slice(0, 300)}…` : reason}`;
  if (fix.undone) {
    return [
      why,
      ...(fix.undonePatch ? [`What the undo took out is saved at ${fix.undonePatch}`] : []),
      "Put the ignore rules back, commit the task's work without those files, then run the task again.",
    ].join("\n");
  }
  return [
    why,
    `Files: ${fix.held.files.join(", ") || "not known"}`,
    ...(fix.undonePatch ? [`Its changes are saved at ${fix.undonePatch}`] : []),
    `${HELD_QUICK_FIX_PLACES}. Put the files back or keep them, commit, then run the task again.`,
  ].join("\n");
}

/** What the fix session did, in a line or two; empty when there was none. */
function formatQuickFix(record: RunQuickReviewRecord): string[] {
  const fix = record.fix;
  if (!fix) return [];
  const who = `${fix.vendor}, ${fix.model || "the loaded model"}`;
  if (fix.notStarted) {
    return [`⚠ The fix session (${who}) could not start: ${fix.notStarted}. Its ${fix.findings.length} finding(s) are deferred.`];
  }
  const lines = [
    fix.undone
      ? `Fix session (${who}): its changes were put back.`
      : fix.changedFiles.length > 0
        ? `Fix session (${who}) changed ${fix.changedFiles.length} file(s): ${fix.changedFiles.join(", ")}`
        : `Fix session (${who}) ${fix.held ? "ran" : "changed no file"}.`,
  ];
  if (fix.repair) {
    lines.push(
      `Repair after ${fix.repair.after === "check" ? "the check" : "failed validation"} changed ` +
        `${fix.repair.changedFiles.length} file(s)` + (fix.repair.error ? ` — ⚠ ${fix.repair.error}` : ""),
    );
  }
  for (const check of fix.checks ?? []) lines.push(...formatQuickCheck(check));
  if (fix.undone) lines.push(`⚠ Fix undone, its findings deferred: ${fix.undone}`);
  if (fix.held) {
    const state = fix.undone ? "Nothing more is committed" : "Fix not undone";
    lines.push(`⚠ ${state}, so the task is not completed: it ${fix.held.reason}`);
    if (!fix.undone) lines.push(`${HELD_QUICK_FIX_PLACES}.`);
  }
  if (fix.undonePatch) lines.push(`${fix.held && !fix.undone ? "Its changes are" : "What the undo took out is"} saved at ${fix.undonePatch}`);
  if (fix.undoneValidation) lines.push(`⚠ Validation failed after the undo: ${fix.undoneValidation}`);
  if (fix.error) lines.push(`⚠ Fix session: ${fix.error}`);
  return lines;
}

/** What one check of the fix said. */
function formatQuickCheck(check: RunQuickCheckRecord): string[] {
  if (check.notRun) return [`⚠ The fix was not checked: ${check.notRun}. Validation passed with it.`];
  const reported = check.findings.length > 0 ? ` (reported ${check.findings.join(", ")})` : "";
  const lines = [
    check.passed ? `Check of the fix: passed${reported}` : `⚠ Check of the fix: must-fix problems found${reported}`,
  ];
  if (check.omittedFiles?.length) {
    lines.push(`⚠ ${check.omittedFiles.length} file(s) left out of the check's diff, which was too long: ${check.omittedFiles.join(", ")}`);
  }
  return lines;
}

/** `N finding(s) from X of Y reviewer(s)`, and how many more the check of the fix reported. */
function findingCounts(record: RunQuickReviewRecord): string {
  const fromChecks = record.findings.filter((f) => f.check !== undefined);
  const repeated = fromChecks.some((f) => f.sameAs !== undefined);
  return `${problemCount(record.findings.filter((f) => f.check === undefined))} ` +
    `from ${record.usable} of ${record.reviews} reviewer(s)` +
    (fromChecks.length > 0 ? `, ${repeated ? problemCount(fromChecks) : fromChecks.length} from the check of the fix` : "");
}

function formatPreRunFiles(files: readonly string[]): string {
  return `Left out of the diff, may hold changes from before the run: ${files.join(", ")}`;
}

/**
 * The lines printed when the step ends: every finding, then what went wrong.
 * No truncation: a review that hides part of its result is what it exists
 * to avoid.
 */
export function formatQuickReviewFindings(record: RunQuickReviewRecord): string[] {
  const lines: string[] = [];
  if (record.omittedFiles?.length) {
    lines.push(
      `⚠ ${record.omittedFiles.length} file(s) left out of the reviewers' diff, which was too long: ` +
        record.omittedFiles.join(", "),
    );
  }
  if (record.preRunFiles?.length) lines.push(`⚠ ${formatPreRunFiles(record.preRunFiles)}`);
  if (record.notRun) {
    lines.push(`⚠ Quick review did not run: ${record.notRun}.`);
    for (const failure of record.failures ?? []) lines.push(`  ${failure}`);
    lines.push("  The task's own validation still passed — continuing without quick review findings.");
    return lines;
  }
  lines.push(`${findingCounts(record)}: ${outcomeCounts(record)}`);
  for (const f of record.findings) {
    const where = f.location ? ` (${f.location})` : "";
    const who = f.check === undefined ? `reviewer ${f.reviewer}` : "check of the fix";
    lines.push(`• ${f.id} [${f.severity}/${f.verdict} → ${f.outcome}] ${f.title}${where} — ${who}${f.sameAs ? `, same problem as ${f.sameAs}` : ""}`);
    lines.push(`    ${f.scenario}`);
    lines.push(`    ${f.outcome}: ${f.reason}`);
  }
  for (const failure of record.failures ?? []) lines.push(`⚠ ${failure}`);
  lines.push(...formatQuickFix(record));
  const cost = formatQuickReviewCost(record);
  if (cost) lines.push(cost);
  return lines;
}

/**
 * The quick review line for the end-of-run summary, or `[]` when the step was
 * off. A step that did not run says so, so it cannot read as one that found
 * nothing.
 */
export function formatRunQuickReviewStatus(record: RunQuickReviewRecord | undefined, runId?: string): string[] {
  if (!record) return [];
  const cost = formatQuickReviewCost(record);
  const preRun = record.preRunFiles?.length ? [`        ${formatPreRunFiles(record.preRunFiles)}`] : [];
  if (record.notRun) {
    return [`Quick review: ⚠ DID NOT RUN — ${record.notRun}`, ...(cost ? [`        ${cost}`] : []), ...preRun];
  }
  const { deferred } = countOutcomes(record);
  const lines = [
    `Quick review: ${findingCounts(record)} (${record.model || "the loaded model"}) — ${outcomeCounts(record)}`,
  ];
  for (const line of formatQuickFix(record)) lines.push(`        ${line}`);
  if (cost) lines.push(`        ${cost}`);
  if (record.omittedFiles?.length) {
    lines.push(`        ${record.omittedFiles.length} file(s) left out of the diff: ${record.omittedFiles.join(", ")}`);
  }
  lines.push(...preRun);
  if (deferred > 0) {
    lines.push(`        Deferred findings: hench review pending ${runId ?? "<run-id>"}`);
  }
  return lines;
}

/** What the step cost: USD, tokens and time. Empty when nothing was measured. */
export function formatQuickReviewCost(record: RunQuickReviewRecord): string {
  const parts: string[] = [];
  if (record.costUsd !== undefined) parts.push(`$${record.costUsd.toFixed(2)}`);
  const tokens = (s: RunReviewSpend) => `${s.input + s.cacheCreationInput + s.cacheReadInput} in / ${s.output} out tokens`;
  if (record.spend) parts.push(`${record.spend.turns} call(s), ${tokens(record.spend)}`);
  if (record.fix?.spend) parts.push(`fix ${record.fix.spend.turns} turn(s), ${tokens(record.fix.spend)}`);
  if (record.durationMs !== undefined) parts.push(`${(record.durationMs / 1000).toFixed(1)}s`);
  return parts.length > 0 ? `Cost: ${parts.join(", ")}` : "";
}

/**
 * Render a run's deferred quick findings for `hench review pending`. The ids
 * are the record's `q` ids, which the capture step takes as they are. A
 * problem reported more than once is listed once.
 */
export function formatDeferredQuickFindings(
  runId: string,
  /** Where the findings were read: the report's path, or a note naming the run record. */
  recordLabel: string,
  findings: readonly RunQuickReviewFinding[],
): string[] {
  const deferred = deferredQuickProblems(findings);
  if (deferred.length === 0) {
    return [`No deferred quick review findings for run ${runId}.`, `Quick review record: ${recordLabel}`];
  }
  const titles = new Map(findings.map((f) => [f.id, f.title]));
  const noun = deferred.some((f) => f.repeats) ? "problem(s)" : "finding(s)";
  const lines = [
    `${deferred.length} deferred quick review ${noun} from run ${runId}:`,
    `Quick review record: ${recordLabel}`,
    "",
  ];
  for (const f of deferred) {
    lines.push(`  ${f.id}  [${f.severity}/${f.verdict}] ${f.title}`);
    if (f.location) lines.push(`      ${f.location}`);
    lines.push(`      ${f.scenario}`);
    if (f.expected) lines.push(`      expected: ${f.expected}`);
    lines.push(`      reason: ${f.reason}`);
    if (f.repeats) lines.push(`      also reported as: ${f.repeats.map((id) => `${id} "${titles.get(id)}"`).join(", ")}`);
    lines.push("");
  }
  lines.push(
    "Capture what is worth tracking with the /ndx-adversarial-review skill,",
    `naming the run and the ids above (e.g. "capture ${deferred[0]!.id} from run ${runId}").`,
  );
  return lines;
}

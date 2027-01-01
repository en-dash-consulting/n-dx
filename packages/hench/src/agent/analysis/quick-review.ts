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
import type { RunQuickReviewFinding, RunQuickReviewRecord } from "../../schema/index.js";
import { REVIEW_REPORT_SUBDIR, parseReviewReport } from "./adversarial-review.js";
import type { ReviewFinding } from "./adversarial-review.js";
import { readGit, readIgnored } from "./review-repairs.js";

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
  /** Whether git ignored a repository-relative path, or a folder it is in. */
  wasIgnored: (path: string) => boolean;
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
 * @returns `unavailable`, with the reason, when any part could not be read.
 */
export async function readQuickReviewBaseline(
  projectDir: string,
): Promise<{ baseline: QuickReviewBaseline } | { unavailable: string }> {
  try {
    const origin = captureRunGitOrigin(projectDir);
    if (!origin.worktreeRoot || !origin.startHead) throw new Error("git could not say which commit is checked out");
    // Without rename detection a rename is a deletion and a new file, so both of its names are listed.
    const status = await readGit(projectDir, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"]);
    const entries = status.split("\0").filter(Boolean);
    const baselineDirty = entries.map((entry) => entry.slice(3));
    return {
      baseline: {
        baselineDirty,
        baselineUntracked: entries.filter((entry) => entry.startsWith("?? ")).map((entry) => entry.slice(3)),
        baselineOnDisk: await pathsOnDisk(projectDir, baselineDirty),
        wasIgnored: await readIgnored(projectDir),
        origin,
      },
    };
  } catch (err) {
    return { unavailable: (err as Error).message };
  }
}

/**
 * The entry git listed when it ignored `path`: the outermost ignored folder
 * it is in, else the path itself. Undefined when git did not ignore it.
 */
function ignoredEntry(path: string, wasIgnored: (path: string) => boolean): string | undefined {
  for (let slash = path.indexOf("/"); slash !== -1; slash = path.indexOf("/", slash + 1)) {
    const folder = path.slice(0, slash + 1);
    if (wasIgnored(folder)) return folder;
  }
  if (wasIgnored(path)) return path;
  // A nested repository is `dir/` while ignored and `dir` once added.
  return wasIgnored(`${path}/`) ? `${path}/` : undefined;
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
 * A path git ignored before the run, or in a folder it ignored, is named and
 * never shown, committed by the run or not. That goes by path: an ignored file
 * moved to another name is not recognised, since builds remove ignored files
 * all the time.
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

  const unignored = new Set<string>();
  /** True for a path git ignored before the run; notes the entry it belongs to. */
  const wasIgnored = (path: string): boolean => {
    const entry = opts.wasIgnored && ignoredEntry(path, opts.wasIgnored);
    if (entry !== undefined) unignored.add(entry);
    return entry !== undefined;
  };

  const changed = parseNameStatus(nameStatus);
  const entries = pairDiffWithNames(splitGitDiff(diff), changed.map((file) => file.path)).map((entry, index) => {
    // A file the run moved carries its earlier edits to the new name.
    const { path, from, added } = changed[index]!;
    return preRun.has(path) || (from !== undefined && preRun.has(from)) || (added && mayBeMoved(path))
      ? { path, test: entry.test, preRun: true }
      : entry;
  }).filter((entry) => !wasIgnored(entry.path));
  const listed = new Set(changed.map((file) => file.path));
  for (const path of untracked) {
    if (baseline.has(path) || matchesProjectPath(path, opts.bookkeepingPaths, repoPrefix) || wasIgnored(path)) continue;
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
    ...(unignored.size > 0 ? { unignored: shortenUnignored([...unignored].sort()) } : {}),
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
  if (scope.omittedFiles.length > 0) {
    parts.push(
      "",
      "Changed files left out because the diff is too long (you cannot see them; do not guess at their contents):",
      ...scope.omittedFiles.map((p) => `- ${p}`),
    );
  }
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

/** Why findings are deferred while the step only reports. */
export const QUICK_REVIEW_DEFERRED_REASON =
  "quick review only reports findings for now; the fix step is not built yet";

/** A settled finding before the step numbers it. */
export type UnnumberedQuickFinding = Omit<RunQuickReviewFinding, "id">;

/**
 * Read one reviewer's reply into findings with the outcome hench gives them.
 * The reply has no `action`, so the parser's reading of it is discarded:
 * must-fix and should-fix findings are deferred, the rest dropped.
 *
 * @returns null when the reply holds no usable report.
 */
export function readQuickReviewReply(text: string, reviewer: number): UnnumberedQuickFinding[] | null {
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

function settleQuickFinding(f: ReviewFinding, reviewer: number): UnnumberedQuickFinding {
  const report = f.verdict === "must-fix" || f.verdict === "should-fix";
  return {
    reviewer,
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

/** Give the findings their `q` ids, in order. */
export function numberQuickFindings(findings: readonly UnnumberedQuickFinding[]): RunQuickReviewFinding[] {
  return findings.map((f, index) => ({ id: `q${index + 1}`, ...f }));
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
    const file = locationFile(f.location);
    if (file) byFile.push([file, f.reviewer]);
    const title = f.title.trim().toLowerCase();
    if (title) byTitle.push([title, f.reviewer]);
  }
  return { byFile: countDistinct(byFile), byTitle: countDistinct(byTitle) };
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

/** `.hench/reviews/<run-id>-quick-reviewer-<n>.txt`: a reply that held no usable report. */
export function quickReviewReplyPath(henchDir: string, runId: string, reviewer: number): string {
  return join(henchDir, REVIEW_REPORT_SUBDIR, `${runId}-quick-reviewer-${reviewer}.txt`);
}

/** Save one reviewer's unusable reply as it came. Returns the path written. */
export async function writeQuickReviewReply(henchDir: string, runId: string, reviewer: number, text: string): Promise<string> {
  const path = quickReviewReplyPath(henchDir, runId, reviewer);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text, "utf-8");
  return path;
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

function countOutcomes(record: RunQuickReviewRecord): { deferred: number; dropped: number } {
  const deferred = record.findings.filter((f) => f.outcome === "deferred").length;
  return { deferred, dropped: record.findings.length - deferred };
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
  const { deferred, dropped } = countOutcomes(record);
  lines.push(
    `${record.findings.length} finding(s) from ${record.usable} of ${record.reviews} reviewer(s): ` +
      `${deferred} deferred, ${dropped} dropped`,
  );
  for (const f of record.findings) {
    const where = f.location ? ` (${f.location})` : "";
    lines.push(`• ${f.id} [${f.severity}/${f.verdict} → ${f.outcome}] ${f.title}${where} — reviewer ${f.reviewer}`);
    lines.push(`    ${f.scenario}`);
  }
  for (const failure of record.failures ?? []) lines.push(`⚠ ${failure}`);
  if (deferred > 0) lines.push("Quick review only reports findings for now: none of them was fixed.");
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
  const { deferred, dropped } = countOutcomes(record);
  const lines = [
    `Quick review: ${record.findings.length} finding(s) from ${record.usable} of ${record.reviews} reviewer(s) ` +
      `(${record.model || "the loaded model"}) — ${deferred} deferred, ${dropped} dropped; reported only, not fixed`,
  ];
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
  if (record.spend) {
    const s = record.spend;
    const input = s.input + s.cacheCreationInput + s.cacheReadInput;
    parts.push(`${s.turns} call(s), ${input} in / ${s.output} out tokens`);
  }
  if (record.durationMs !== undefined) parts.push(`${(record.durationMs / 1000).toFixed(1)}s`);
  return parts.length > 0 ? `Cost: ${parts.join(", ")}` : "";
}

/**
 * Render a run's deferred quick findings for `hench review pending`. The ids
 * are the record's `q` ids, which the capture step takes as they are.
 */
export function formatDeferredQuickFindings(
  runId: string,
  /** Where the findings were read: the report's path, or a note naming the run record. */
  recordLabel: string,
  findings: readonly RunQuickReviewFinding[],
): string[] {
  const deferred = findings.filter((f) => f.outcome === "deferred");
  if (deferred.length === 0) {
    return [`No deferred quick review findings for run ${runId}.`, `Quick review record: ${recordLabel}`];
  }
  const lines = [
    `${deferred.length} deferred quick review finding(s) from run ${runId}:`,
    `Quick review record: ${recordLabel}`,
    "",
  ];
  for (const f of deferred) {
    lines.push(`  ${f.id}  [${f.severity}/${f.verdict}] ${f.title}`);
    if (f.location) lines.push(`      ${f.location}`);
    lines.push(`      ${f.scenario}`);
    if (f.expected) lines.push(`      expected: ${f.expected}`);
    lines.push(`      reason: ${f.reason}`, "");
  }
  lines.push(
    "Capture what is worth tracking with the /ndx-adversarial-review skill,",
    `naming the run and the ids above (e.g. "capture ${deferred[0]!.id} from run ${runId}").`,
  );
  return lines;
}

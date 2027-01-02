/**
 * Hench's own runtime artifacts — paths hench writes as a side effect of
 * running, as distinct from operator-authored content.
 *
 * Two consumers must agree on this list:
 * - `hench init` gitignores these paths (`cli/commands/init.ts`)
 * - the pre-run git gate discounts them (`agent/lifecycle/pre-run-commit-gate.ts`)
 *
 * Both are needed. Gitignoring keeps the paths out of `git status` on a
 * freshly initialized project; the discount is what makes the gate correct on
 * a project initialized before those entries existed, on one whose
 * `.gitignore` the operator has since edited, and on one that is not using
 * `hench init` at all.
 *
 * Without the discount, `.hench/locks/` — created at process startup, before
 * the gate fires — reads back as one untracked path, and an autonomous run
 * refuses to start with "1 uncommitted file(s), 0 line(s) changed in the
 * working tree": blocked by a lock it created itself. The lock is removed on
 * exit, so the tree looks clean to anyone who checks afterwards and the
 * message reads as unreproducible.
 *
 * Deliberately narrow. `.hench/config.json` is operator-authored and is
 * expected to be tracked, so `.hench/` as a whole is *not* discounted — only
 * the per-run and per-session output paths below.
 *
 * `.hench/session-cache.json` earns its place the hard way: it was committed
 * on this branch by the very `git add -A` described above, and then rewritten
 * by the next orientation, so an autonomous run would refuse to start against
 * a file it had just written itself. An ignore line alone does not fix that
 * once the file is tracked — the untrack and the discount are both required.
 *
 * `.hench/mcp/` arrived the same way. 0.7.1 began writing a per-run MCP config
 * there for every Claude-vendor run but never added it here, and this repo's
 * own `.gitignore` already listed it — so dogfooding never tripped it while
 * every consumer project refused the completion of the run that wrote the
 * file, reset the task to pending, and could refuse the next run too (the
 * config is swept by age, not at run end). A gitignore entry the project has
 * not got is exactly what this list exists to stop mattering.
 *
 * @module hench/store/artifacts
 */

import { isAbsolute, relative as relativePath } from "node:path";
import { realpath } from "node:fs/promises";
import { execStdout } from "../process/exec.js";
import { CLI_LOG_FILENAME } from "../prd/llm-gateway.js";
import { RUN_QUEUE_FILE } from "../queue/run-queue.js";
import {
  AGENT_MCP_DIRNAME,
  LOCKS_DIRNAME,
  PLANNING_PATHS,
  RECOVERY_DIRNAME,
  REX_MACHINE_LOCAL_PATHS,
  REVIEWS_DIRNAME,
  RUNS_DIRNAME,
  stateDirNameUnder,
  USAGE_CURSORS_DIRNAME,
} from "./paths.js";

/**
 * What hench writes inside its own state directory and never wants committed,
 * relative to that directory.
 *
 * Directory entries carry a trailing slash (git's own convention for
 * "directory only"); {@link isHenchRuntimeArtifact} relies on that shape to
 * tell the two kinds apart.
 */
const RUNTIME_ENTRIES_IN_HENCH_DIR: readonly string[] = [
  `${RUNS_DIRNAME}/`,
  `${LOCKS_DIRNAME}/`,
  `${USAGE_CURSORS_DIRNAME}/`,
  `${REVIEWS_DIRNAME}/`,
  `${RECOVERY_DIRNAME}/`,
  `${AGENT_MCP_DIRNAME}/`,
  "session-cache.json",
  // The planned run queue (queue/run-queue.ts): the dashboard writes it, and
  // a run takes its picked item off, so it changes under the gates mid-run.
  RUN_QUEUE_FILE,
  // The queue's write lock, held for milliseconds by either writer.
  `${RUN_QUEUE_FILE}.lock`,
];

/**
 * Runtime output that sits at the project root on either layout.
 *
 * `.run-logs/` is the run log directory. It is created when the run starts —
 * the log is written as the run goes, not assembled at the end — so it exists
 * while that same run's completion gate looks at the tree. Without the
 * discount, the first run in a project that has not got the ignore line yet
 * refuses to complete over a directory it created itself: the `.hench/mcp/`
 * story above, again.
 */
const RUNTIME_ENTRIES_AT_ROOT: readonly string[] = [
  ".hench-commit-msg.txt",
  ".ndx-commit-msg.txt",
  ".run-logs/",
  // The vendor-CLI invocation log llm-client appends to on every spawn, and
  // the name it rotates to. n-dx's own output: a run that probed credentials
  // or started an agent has written it, and the gate refused to complete over
  // it in every project `ndx init` had not ignored it for.
  CLI_LOG_FILENAME,
  `${CLI_LOG_FILENAME}.1`,
];

/**
 * `.gitignore` lines `hench init` writes for a project, named for the layout it
 * is on.
 *
 * @param henchDirName  Hench's state directory, relative to the project root
 *                      and with forward slashes — `.hench` or `.ndx/hench`.
 */
export function henchRuntimeGitignoreEntries(henchDirName: string): string[] {
  return [
    ...RUNTIME_ENTRIES_IN_HENCH_DIR.map((entry) => `${henchDirName}/${entry}`),
    ...RUNTIME_ENTRIES_AT_ROOT,
  ];
}

/**
 * Every path shape that is hench's runtime output, on *either* layout.
 *
 * Deliberately not layout-resolved, unlike everything else that names a
 * directory. {@link isHenchRuntimeArtifact} is a classifier, not a path
 * constructor: it answers "did hench write this?" about a path git handed it,
 * and `.ndx/hench/locks/` is hench's runtime state whoever is asking. No
 * project has both shapes, and `.ndx/` is n-dx's container by definition — so
 * accepting both is not a false positive waiting to happen, and it spares the
 * gate's several callers from threading a project root down to a string match.
 *
 * `hench init` must **not** use this list: a writer has to pick one layout, and
 * writing the other one's ignore lines into `.gitignore` is noise at best.
 */
export const HENCH_RUNTIME_GITIGNORE_ENTRIES: readonly string[] = [
  ...henchRuntimeGitignoreEntries(stateDirNameUnder("hench", "legacy")),
  // Root-relative entries are the same on both layouts, so only the ones
  // inside the state directory are repeated.
  ...henchRuntimeGitignoreEntries(stateDirNameUnder("hench", "ndx"))
    .filter((entry) => !RUNTIME_ENTRIES_AT_ROOT.includes(entry)),
];

/** Normalize native separators, preserving literal POSIX backslashes. */
function normalize(path: string): string {
  // Decoded Git paths can contain literal backslashes on POSIX. Treating
  // those as separators would put a root-level `.rex\\changes\\notes.md`
  // inside the PRD rollback scope and discard the operator's work.
  return (process.platform === "win32" ? path.replace(/\\/g, "/") : path).replace(/^\.\//, "");
}

/**
 * True when `path` (repository-relative, as git reports it) is covered by one
 * of the project-relative `patterns`.
 *
 * A pattern with a trailing slash matches the directory itself — with or
 * without that slash, because `git status --porcelain` collapses a wholly
 * untracked directory to `?? .hench/locks/` but reports individual files once
 * any sibling is tracked — and everything beneath it. A pattern without one
 * matches that exact path.
 *
 * `repoPrefix` is applied to the *pattern* rather than stripped from the path:
 * every path hench cares about is expressed relative to its project, and that
 * direction keeps a sibling project's `other/.hench/runs/` outside the match —
 * it is somebody else's uncommitted work. See {@link repoRelativePrefix}.
 *
 * The single matcher for every porcelain line hench judges. Two copies of this
 * rule existed — this one and the uncommitted-work gate's discount list — which
 * meant the pre-run gate and the post-run gate could be fixed apart and disagree
 * about the same line.
 *
 * @param path Repository-relative path, as reported by git.
 * @param patterns Project-relative paths; trailing slash means "and beneath".
 * @param repoPrefix The project's location within the repo, from
 *   {@link repoRelativePrefix}; `""` when the project is the repo root.
 */
export function matchesProjectPath(
  path: string,
  patterns: readonly string[],
  repoPrefix = "",
): boolean {
  const normalized = normalize(path);
  return patterns.some((entry) => {
    const target = repoPrefix + normalize(entry);
    if (target.endsWith("/")) {
      return (
        normalized === target ||
        normalized === target.slice(0, -1) ||
        normalized.startsWith(target)
      );
    }
    return normalized === target;
  });
}

/**
 * True when `path` is one of hench's own runtime artifacts.
 *
 * @param path Repository-relative path, as reported by git.
 * @param repoPrefix The project's location within the repo, from
 *   {@link repoRelativePrefix}; `""` when the project is the repo root.
 */
export function isHenchRuntimeArtifact(path: string, repoPrefix = ""): boolean {
  return matchesProjectPath(path, HENCH_RUNTIME_GITIGNORE_ENTRIES, repoPrefix);
}

/**
 * Where the project sits inside its repository, as a porcelain path prefix.
 *
 * **`git status --porcelain` reports paths relative to the repository root, not
 * to the directory it was invoked from.** That is the whole reason this
 * function exists, and it is the assumption every match above rests on. A run
 * in `sub/` sees `?? sub/.hench/locks/run.lock`, so matching that against a
 * bare `.hench/locks/` fails and hench's own lock file counts as operator work
 * — which made the gate refuse to start on a file it had just created, then
 * remove it on exit so the tree read clean to anyone who looked afterwards.
 *
 * Every path hench cares about is expressed relative to `projectDir`, so the
 * prefix is applied to the pattern rather than stripped from each line. That
 * keeps a sibling project's `other/.hench/runs/` outside the match: it is
 * somebody else's uncommitted work, not this project's runtime state.
 *
 * @param projectDir - the directory hench is operating on
 * @returns `""` when the project *is* the repo root, otherwise a `sub/`-style
 *   prefix. Also `""` when the directory is not in a repository or git is
 *   unavailable — `execStdout` resolves empty rather than throwing, and the
 *   pre-nesting behaviour is the right thing to fall back to.
 */
export async function repoRelativePrefix(projectDir: string): Promise<string> {
  return await knownRepoPrefix(projectDir) ?? "";
}

/**
 * {@link repoRelativePrefix} for a caller that must not take a project for the
 * whole repository: undefined when the place is not known, because the directory
 * is not in a repository or git gave no answer.
 */
export async function knownRepoPrefix(projectDir: string): Promise<string | undefined> {
  const root = (
    await execStdout("git", ["rev-parse", "--show-toplevel"], {
      cwd: projectDir,
      timeout: 15_000,
    })
  ).trim();
  if (!root) return undefined;

  // Both sides must be canonical before they can be subtracted. `git rev-parse`
  // resolves symlinks and `projectDir` generally has not: on macOS a path under
  // `/var/...` or `/tmp/...` comes back as `/private/var/...`, and a symlinked
  // home or checkout does the same anywhere. Comparing the two raw strings
  // yields a `..`-laden relative path, the guard below discards it, and the
  // prefix silently falls back to "" — leaving exactly the bug this function
  // was written to fix, on developer machines only.
  const canonical = await realpath(projectDir).catch(() => projectDir);
  const canonicalRoot = await realpath(root).catch(() => root);

  const rel = relativePath(canonicalRoot, canonical).replaceAll("\\", "/");
  // A `..` part means projectDir is outside the reported root, which should not
  // happen — treat it as unknown rather than building a nonsense prefix. A folder
  // may be called `..scratch`. On another drive of Windows the path is absolute.
  if (rel === ".." || rel.startsWith("../") || isAbsolute(rel)) return undefined;
  return rel && `${rel}/`;
}

/**
 * Split `git status --porcelain` output into lines without damaging them.
 *
 * **Never `trim()` porcelain output.** The XY status field is two columns wide
 * and the first is blank for an unstaged-only change, so a leading space is
 * part of the format: a trim eats it from the *first* line only, and every
 * subsequent field shifts left by one. The path then parses one character
 * short (`.rex/prd_tree/…` → `rex/prd_tree/…`, matching no discount rule) and
 * `isFullyStaged` reads the worktree column as the index column, so ` M file`
 * masquerades as staged and is discounted outright. Both failures apply to
 * whichever entry git happened to report first, which is why they looked
 * intermittent.
 *
 * Blank lines are dropped and a trailing `\r` is tolerated; nothing else about
 * a line is altered.
 */
export function splitPorcelainLines(output: string): string[] {
  return output.split(/\r?\n/).filter((line) => line.trim().length > 0);
}

function unquotePorcelainPath(path: string): string {
  const trimmed = path.trim();
  if (trimmed.length < 2 || !trimmed.startsWith('"') || !trimmed.endsWith('"')) return trimmed;
  // Porcelain quotes bytes, not just the enclosing string. Exact rollback
  // pathspecs must receive the real name, including UTF-8 octal sequences.
  const escapes: Record<string, string> = {
    a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", '"': '"', "\\": "\\",
  };
  return trimmed.slice(1, -1).replace(/(?:\\[0-7]{3})+|\\([abfnrtv"\\])/g, (encoded, named: string | undefined) => {
    if (named !== undefined) return escapes[named]!;
    const bytes = encoded.match(/[0-7]{3}/g)!.map((octal: string) => Number.parseInt(octal, 8));
    return Buffer.from(bytes).toString("utf8");
  });
}

/**
 * Index of the " -> " separating an R/C line's source from its target. Git
 * quotes any path containing a space, so a separator inside a path is always
 * inside quotes: skip a quoted source to its closing quote (a backslash
 * escapes the next character), otherwise the source is unquoted and has no
 * space, so the first " -> " is the separator. -1 when there is none.
 */
function renameArrowIndex(path: string): number {
  if (!path.startsWith('"')) return path.indexOf(" -> ");
  let i = 1;
  while (i < path.length && path[i] !== '"') i += path[i] === "\\" ? 2 : 1;
  return path.startsWith(" -> ", i + 1) ? i + 1 : -1;
}

/** Split a porcelain line into its path(s);`from` is set only for R/C lines. */
function splitPorcelainPaths(line: string): { from?: string; to: string } {
  const status = line.slice(0, 2);
  const path = line.length > 3 ? line.slice(3) : line.trim();

  if (status.includes("R") || status.includes("C")) {
    const arrow = renameArrowIndex(path);
    if (arrow !== -1) {
      return {
        from: unquotePorcelainPath(path.slice(0, arrow)),
        to: unquotePorcelainPath(path.slice(arrow + 4)),
      };
    }
  }
  return { to: unquotePorcelainPath(path) };
}

/**
 * Extract the working-tree path from one `git status --porcelain` line.
 *
 * Porcelain v1 format is two status characters, a space, then the path.
 * Rename and copy entries (status `R`/`C`) carry `old -> new`; the second
 * half is the path that exists on disk. Paths containing spaces or other
 * special characters are wrapped in double quotes, which are stripped here so
 * the result compares against real path strings. The arrow split is gated on
 * the status characters rather than applied unconditionally, so a filename
 * that merely contains " -> " is not truncated.
 */
export function parsePorcelainPath(line: string): string {
  return splitPorcelainPaths(line).to;
}

/** The source path of an R/C porcelain line, or undefined for any other line. */
export function porcelainSourcePath(line: string): string | undefined {
  return splitPorcelainPaths(line).from;
}

/**
 * True when every path a porcelain line leaves changed matches `patterns`. A
 * rename (R) removes its source, so the source must match as well as the
 * target: a move out of a non-matching path into one is not matched by its
 * target alone. A copy (C) leaves its source in place, so only the target counts.
 */
export function matchesPorcelainLine(
  line: string,
  patterns: readonly string[],
  repoPrefix = "",
): boolean {
  const { from, to } = splitPorcelainPaths(line);
  const isRename = line.slice(0, 2).includes("R");
  return (
    matchesProjectPath(to, patterns, repoPrefix) &&
    (!isRename || from === undefined || matchesProjectPath(from, patterns, repoPrefix))
  );
}

/**
 * A porcelain line's path for display: `old -> new` for an R/C line, so a move
 * out of a non-planning path names its source, otherwise the plain path.
 */
export function formatPorcelainPath(line: string): string {
  const { from, to } = splitPorcelainPaths(line);
  return from === undefined ? to : `${from} -> ${to}`;
}

/**
 * Drop hench's own runtime artifacts from a list of `git status --porcelain`
 * lines, leaving only paths that represent operator work.
 *
 * `projectDir` is required rather than defaulted because porcelain paths are
 * repo-root-relative and the artifact list is project-relative: without it the
 * two cannot be compared, and a default would silently reintroduce the
 * nested-project bug at whichever call site forgot to pass one. Making it
 * mandatory means the compiler, not a reviewer, checks that the callers agree.
 *
 * @param porcelainLines - porcelain lines, as produced for `projectDir`
 * @param projectDir - the directory those lines were collected for
 * @see HENCH_RUNTIME_GITIGNORE_ENTRIES — the list, shared with `hench init`
 * @see repoRelativePrefix — why the project's position in the repo matters
 */
export async function excludeHenchRuntimeArtifacts(
  porcelainLines: string[],
  projectDir: string,
): Promise<string[]> {
  const prefix = await repoRelativePrefix(projectDir);
  return porcelainLines.filter((line) => !isHenchRuntimeArtifact(parsePorcelainPath(line), prefix));
}

/** A dirty tree split into n-dx's own planning files and everything else. */
export interface PlanningSplit {
  /**
   * Repository-relative paths of dirty planning files, as git reported them.
   * A rename or copy contributes both its paths, so committing the list
   * records the source's deletion too.
   */
  planning: string[];
  /**
   * The remaining porcelain lines, less rex's machine-local files
   * (`REX_MACHINE_LOCAL_PATHS`): work the pre-run gate still refuses on.
   */
  other: string[];
}

/**
 * Split porcelain lines (hench's runtime artifacts already dropped) into
 * n-dx's planning files, {@link PLANNING_PATHS}, and the rest.
 *
 * A rename or copy counts as planning only when both of its paths are: the
 * pre-run commit stages by path, and a rename out of `src/` into `.rex/`
 * would otherwise land half of an operator's change in n-dx's commit.
 *
 * Each file counts once. Git has two lines for one that was taken out with
 * `git rm --cached` and is still in the folder: deleted, and untracked.
 *
 * @param porcelainLines - porcelain lines, as produced for `projectDir`
 * @param projectDir - the directory those lines were collected for
 */
export async function splitPlanningPaths(
  porcelainLines: string[],
  projectDir: string,
): Promise<PlanningSplit> {
  const prefix = await repoRelativePrefix(projectDir);
  const isPlanning = (path: string): boolean => matchesProjectPath(path, PLANNING_PATHS, prefix);
  const split: PlanningSplit = { planning: [], other: [] };
  const once = new Map(porcelainLines.map((line) => [formatPorcelainPath(line), line]));
  for (const line of once.values()) {
    const path = parsePorcelainPath(line);
    const source = renameSource(line);
    // Rex's locks, backups and derived cache: neither committed nor refused on.
    if (source === undefined && matchesProjectPath(path, REX_MACHINE_LOCAL_PATHS, prefix)) continue;
    if (source === undefined) {
      if (isPlanning(path)) split.planning.push(path);
      else split.other.push(line);
    } else if (isPlanning(path) && isPlanning(source)) {
      split.planning.push(source, path);
    } else {
      split.other.push(line);
    }
  }
  return split;
}

/** The `old` half of a rename or copy line (`R  old -> new`), unquoted; else undefined. */
function renameSource(line: string): string | undefined {
  const status = line.slice(0, 2);
  if (!status.includes("R") && !status.includes("C")) return undefined;
  const body = line.slice(3);
  const arrow = body.lastIndexOf(" -> ");
  if (arrow === -1) return undefined;
  const old = body.slice(0, arrow).trim();
  return old.length >= 2 && old.startsWith('"') && old.endsWith('"') ? old.slice(1, -1) : old;
}

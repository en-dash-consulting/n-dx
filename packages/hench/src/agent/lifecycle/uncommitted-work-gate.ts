/**
 * The uncommitted-work gate: a task must not reach `completed` while the work
 * that completes it is still sitting in the working tree.
 *
 * WHY THIS EXISTS (GitHub #363). A run would finish, the agent's files would
 * never be committed, and the only commit to land was hench's own
 * `chore(prd): commit PRD tree changes (task <id> completed)`. The code stayed
 * uncommitted while the PRD recorded the opposite of the truth. Observed three
 * times in one session; one task left a 105-line test file plus a stray
 * `root-test-output.log`, two others left fifteen files including two
 * changesets and a new module. Every one of them had to be recovered by hand.
 *
 * It compounds in `--loop`: the next task starts on a tree still holding the
 * previous task's output, the two tangle together, and the pre-run commit gate
 * — which runs once per invocation, not per iteration — is long past.
 *
 * The gate is deliberately *not* a rollback. It never deletes anything: it
 * refuses the completion claim and names the paths, so the work is still there
 * to be committed. Losing finished work is the bug; discarding it faster is not
 * the fix.
 *
 * @module hench/agent/lifecycle/uncommitted-work-gate
 */

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, relative, resolve, sep } from "node:path";
import { exec, execStdout } from "../../process/exec.js";
import {
  PRD_CACHE_DIRNAME,
  PRD_TREE_DIRNAME,
  TREE_META_FILENAME,
} from "../../prd/rex-gateway.js";
import { relativeToRoot, resolveLayout, type LayoutMode } from "../../prd/llm-gateway.js";
import type { RunUnignored } from "../../schema/index.js";
import { describeUnignored } from "../analysis/ignored-before-run.js";
import {
  V2_CHANGES_DIRNAME,
  V2_INBOX_DIRNAME,
  V2_PRODUCT_DIRNAME,
  resolveHenchPaths,
  stateDirNameUnder,
} from "../../store/paths.js";
import {
  excludeHenchRuntimeArtifacts,
  matchesPorcelainLine,
  matchesProjectPath,
  parsePorcelainPath,
  porcelainSourcePath,
  repoRelativePrefix,
  splitPorcelainLines,
} from "../../store/artifacts.js";

/**
 * The folder the review pass lists to check whether a finding is already
 * tracked, project-relative with a trailing slash: `changes/` on a v2 tree
 * (follow-ups land there), `prd_tree/` on v1.
 */
export function reviewDedupeDir(rexDir: string, layout: "v1" | "v2"): string {
  return `${rexDir}/${layout === "v2" ? V2_CHANGES_DIRNAME : PRD_TREE_DIRNAME}/`;
}

/**
 * The folder where unplaced changes wait. {@link reviewDedupeDir}'s listing
 * does not reach it (`changes/inbox/` has no `index.md`), so the review brief
 * names it as well. Undefined on v1, which has no Inbox.
 */
export function reviewInboxDir(rexDir: string, layout: "v1" | "v2"): string | undefined {
  return layout === "v2" ? `${rexDir}/${V2_CHANGES_DIRNAME}/${V2_INBOX_DIRNAME}/` : undefined;
}

/**
 * One entry in the single definition of the PRD paths hench's own writes
 * touch. {@link prdStagePaths} and `PRD_COMMIT_PATHS` both derive from the
 * list below — the staged set and the discounted set have drifted twice, in
 * both directions, and each drift was invisible until a project hit it:
 * `tree-meta.json` was once discounted by nobody and staged by nobody, so
 * every completion was refused; then the execution log was staged by nobody
 * but still discounted, so in a project that tracks it every completion left
 * it silently dirty and the next autonomous run's pre-run gate refused to
 * start.
 */
interface PrdWritePath {
  /**
   * Path relative to rex's own state directory — forward slashes, no leading
   * or trailing slash. The directory it hangs off (`.rex` or `.ndx/rex`) comes
   * from the layout resolver, never from a literal here: see
   * `stateDirNameUnder` in `store/paths.ts`.
   */
  path: string;
  /** A directory: the gate's discount covers everything beneath it. */
  isDirectory: boolean;
  /**
   * Who lands the write.
   *
   * - `"hench"` — the completion/reset commits stage it.
   * - `"operator"` — hench never stages it; the append-only execution log is
   *   gitignored by `rex init`, and in a repository that tracks it anyway the
   *   operator owns committing it, so the completion path *reports* it
   *   ({@link listOperatorOwnedPrdDirt}) rather than leaving it silently dirty.
   * - `"ephemeral"` — derived state with no author at all. Nobody stages it
   *   and nobody is told about it; it is discounted and otherwise ignored.
   */
  stagedBy: "hench" | "operator" | "ephemeral";
}

/**
 * The single definition. These paths are dirty at gate time by design: the
 * agent's own `rex_update_status` call, and hench's completion write, land
 * here — counting them as leaked work would refuse every completion.
 *
 * `tree-meta.json` is its own entry because it is a tracked sidecar *every*
 * store save rewrites; in a project whose committed copy predated the schema
 * marker the rewrite changed its bytes, and as neither a runtime artifact nor
 * a tree path it once refused every task forever. The execution-log entries
 * carry each status transition's audit line. The legacy `prd.md` is absent
 * because no PRD mutation writes it any more (the commit prompt still stages
 * it when present, as a prompt-only legacy extra).
 *
 * `.cache/` is the dashboard's derived PRD snapshot (`.cache/prd.json`,
 * rewritten by the `ndx start` file watcher on every tree write). It is
 * nobody's work: `rex init` did not gitignore it until this entry's sibling
 * change, so in a project that had the dashboard running during a run, the
 * watcher's rewrite landed in the dirty tree and the completion gate counted
 * a regenerable cache file as leaked work. `"ephemeral"` rather than
 * `"operator"` because reporting it would only tell the operator to commit a
 * file that must never be committed.
 */
const PRD_WRITE_PATHS: readonly PrdWritePath[] = [
  { path: PRD_TREE_DIRNAME, isDirectory: true, stagedBy: "hench" },
  // v2 layers: a v2 tree has `product/` and `changes/` instead of `prd_tree/`,
  // `state.yaml` files included. Absent on a v1 tree, so the staging step's
  // existence check drops them and v1 behaviour is unchanged.
  { path: V2_PRODUCT_DIRNAME, isDirectory: true, stagedBy: "hench" },
  { path: V2_CHANGES_DIRNAME, isDirectory: true, stagedBy: "hench" },
  { path: TREE_META_FILENAME, isDirectory: false, stagedBy: "hench" },
  { path: "execution-log.jsonl", isDirectory: false, stagedBy: "operator" },
  { path: "execution-log.1.jsonl", isDirectory: false, stagedBy: "operator" },
  { path: PRD_CACHE_DIRNAME, isDirectory: true, stagedBy: "ephemeral" },
];

/** One layout's spelling of the definition's paths, as git pathspecs. */
function prdPathsUnder(
  mode: LayoutMode,
  predicate: (entry: PrdWritePath) => boolean,
  { trailingSlash = false }: { trailingSlash?: boolean } = {},
): string[] {
  const rexDirName = stateDirNameUnder("rex", mode);
  return PRD_WRITE_PATHS.filter(predicate).map((entry) => {
    const path = `${rexDirName}/${entry.path}`;
    return trailingSlash && entry.isDirectory ? `${path}/` : path;
  });
}

/**
 * What the completion and reset-deferred commits stage in `projectDir`, before
 * the per-path existence and gitignore filtering `prdPathsToStage` in
 * shared.ts applies.
 *
 * A *writer*, so it resolves the project's actual layout: staging both
 * spellings would hand `git add` a path that does not exist, which is an
 * error, and writing the wrong one stages nothing at all. That is the bug this
 * function replaced a constant to fix — the constant said `.rex/…`, so on a
 * `.ndx/` project `prdPathsToStage` existence-checked a path nothing writes
 * to, found none, and the completion commit landed empty while the gate (see
 * {@link PRD_COMMIT_PATHS}) refused the task over the very writes it had just
 * declined to stage.
 */
export function prdStagePaths(projectDir: string): string[] {
  return prdPathsUnder(resolveLayout(projectDir).mode, (e) => e.stagedBy === "hench");
}

/** Rex's state directory in `projectDir`, relative to it, with forward slashes. */
export function rexDirName(projectDir: string): string {
  const layout = resolveLayout(projectDir);
  return relativeToRoot(layout, layout.rexDir);
}

/**
 * PRD writes hench never stages; dirty ones are the operator's, and are said
 * so. A *classifier* — see {@link PRD_COMMIT_PATHS} on why it covers both
 * layouts rather than resolving one.
 */
export const OPERATOR_PRD_PATHS: readonly string[] = [
  ...prdPathsUnder("legacy", (e) => e.stagedBy === "operator"),
  ...prdPathsUnder("ndx", (e) => e.stagedBy === "operator"),
];

/**
 * What the completion gate discounts: every PRD write path, whoever stages it.
 * A trailing slash marks a directory prefix for {@link findUncommittedWork}'s
 * matcher.
 *
 * Deliberately covers *both* layouts, like `HENCH_RUNTIME_GITIGNORE_ENTRIES`
 * in `store/artifacts.ts` and for the same reason: this is a classifier, not a
 * path constructor. It answers "is this line hench's own PRD bookkeeping?"
 * about a path git handed it, and `.ndx/rex/prd_tree/…` is hench's PRD
 * bookkeeping whoever is asking. No project has both shapes — `.ndx/` present
 * *is* the new layout — so accepting both is not a false positive waiting to
 * happen, and it spares the several call sites from threading a project root
 * down to a string match.
 */
export const PRD_COMMIT_PATHS: readonly string[] = [
  ...prdPathsUnder("legacy", () => true, { trailingSlash: true }),
  ...prdPathsUnder("ndx", () => true, { trailingSlash: true }),
];

/** How many paths the refusal message lists before it truncates. */
const MAX_REPORTED_PATHS = 20;

/**
 * Return the list of entries reported by `git status --porcelain`.
 * Each non-blank line represents a modified, staged, or untracked path.
 * Returns an empty array when the working tree is clean or git is unavailable.
 *
 * Hench's own runtime artifacts are discounted by the callers via
 * {@link excludeHenchRuntimeArtifacts} rather than in here, because that is a
 * policy about what counts as operator work, not a detail of how the paths
 * were obtained — and this function is an injectable seam, so a filter hidden
 * inside the default implementation would silently not apply wherever a
 * caller supplied its own.
 *
 * `--untracked-files=all` matters twice over. By default git collapses a
 * wholly-untracked directory to a single entry — a fresh project reports
 * `?? .hench/`, never `?? .hench/locks/` — so
 * {@link excludeHenchRuntimeArtifacts} could not see what was inside and the
 * run blocked on its own lock file anyway. It also makes the count honest: a
 * directory of forty new files was being reported as "1 uncommitted file(s)".
 */
export async function listDirtyPaths(projectDir: string): Promise<string[]> {
  try {
    const output = await execStdout("git", ["status", "--porcelain", "--untracked-files=all"], {
      cwd: projectDir,
      timeout: 15_000,
    });
    return splitPorcelainLines(output);
  } catch {
    return [];
  }
}

export interface UncommittedWorkOptions {
  /** The directory hench is operating on. */
  projectDir: string;
  /**
   * Paths a later step of the same run will commit, so they are not leaked
   * work. Project-relative; a trailing slash matches the directory and
   * everything beneath it. See {@link PRD_COMMIT_PATHS}.
   */
  discountPaths?: readonly string[];
  /**
   * As {@link discountPaths}, but repository-relative, so a file beside a
   * nested project can be named: a review repair or a quick review fix.
   */
  discountRepoPaths?: readonly string[];
  /**
   * True when a commit of the index still follows this gate — the commit
   * prompt runs `git commit -F`, which lands whatever is staged. Fully-staged
   * paths are then about to be committed and do not count.
   *
   * False on the autoCommit path, where the executor was supposed to have
   * committed already: anything still staged there has no remaining owner,
   * which is precisely the leak this gate exists to catch.
   */
  stagedCommitFollows?: boolean;
  /** Test seam — defaults to the real {@link listDirtyPaths}. */
  deps?: {
    listDirty?: (dir: string) => Promise<string[]>;
  };
}

export interface UncommittedWorkResult {
  /** True when nothing of this run's work is left in the working tree. */
  clean: boolean;
  /** Repository-relative paths that are still uncommitted, in git's order. */
  paths: string[];
  /** Rename endpoints, independent of the single path chosen for display. */
  renames?: RecoveryRename[];
}

export interface RecoveryRename {
  source: string;
  target: string;
}

function recoveryRenames(lines: string[]): RecoveryRename[] {
  return lines.flatMap((line) => {
    const source = line.slice(0, 2).includes("R") ? porcelainSourcePath(line) : undefined;
    return source === undefined ? [] : [{ source, target: parsePorcelainPath(line) }];
  });
}

/**
 * True when a porcelain line describes a path that is wholly staged — index
 * status set, working-tree status clear.
 *
 * `??` (untracked) and `!!` (ignored) are excluded explicitly: their first
 * character is not a staged-state letter, and an untracked file is never
 * picked up by a plain `git commit`.
 *
 * `MM` (staged, then edited again) is deliberately *not* fully staged — the
 * second edit would not be committed, so the path still leaks.
 */
function isFullyStaged(line: string): boolean {
  if (line.length < 2) return false;
  const index = line[0] as string;
  const worktree = line[1] as string;
  if (index === "?" || index === "!") return false;
  return index !== " " && worktree === " ";
}

/**
 * Find the work this run leaves behind in the working tree.
 *
 * Three things are discounted, in order: hench's own runtime artifacts (the
 * same list the pre-run gate discounts, so a lock file hench created itself
 * cannot fail a task), paths a later step of this run will commit, and — only
 * when `stagedCommitFollows` — paths that are wholly staged.
 *
 * Everything else is finished work with no owner.
 */
export async function findUncommittedWork(
  opts: UncommittedWorkOptions,
): Promise<UncommittedWorkResult> {
  const { projectDir, discountPaths = [], discountRepoPaths = [], stagedCommitFollows = false } = opts;
  const listDirty = opts.deps?.listDirty ?? listDirtyPaths;

  const operatorLines = await excludeHenchRuntimeArtifacts(
    await listDirty(projectDir),
    projectDir,
  );
  if (operatorLines.length === 0) return { clean: true, paths: [] };

  const repoPrefix = discountPaths.length > 0 ? await repoRelativePrefix(projectDir) : "";
  // One list, repository-relative: a rename is discounted only when both its paths are.
  const discounted = [...discountPaths.map((p) => repoPrefix + p), ...discountRepoPaths];

  const remaining = operatorLines
    .filter((line) => !(stagedCommitFollows && isFullyStaged(line)))
    .filter((line) => !matchesPorcelainLine(line, discounted));
  const paths = remaining.map((line) => reportedPath(line, discounted));
  const renames = recoveryRenames(remaining);

  return { clean: paths.length === 0, paths, ...(renames.length > 0 ? { renames } : {}) };
}

/**
 * The path to name for a leftover line: its target, except a rename whose
 * target the discount covers but whose source it does not, where the source is
 * what left the tree and the target alone would read as innocent.
 */
function reportedPath(line: string, discounted: readonly string[]): string {
  const target = parsePorcelainPath(line);
  if (!matchesProjectPath(target, discounted)) return target;
  return porcelainSourcePath(line) ?? target;
}

/**
 * The PRD paths ({@link PRD_COMMIT_PATHS}) that are *already* dirty in
 * `projectDir`'s working tree.
 *
 * The same match as the discount in {@link findUncommittedWork}, read the other
 * way round: that asks "what is dirty that the PRD commit won't cover", this
 * asks "what of the PRD is dirty right now".
 *
 * Exists for callers that are about to write the PRD tree and then commit it
 * wholesale. `git add .rex/prd_tree` cannot tell their write from an operator
 * edit that was already sitting there, so the only way to commit just their own
 * work is to check first and decline when something else is in the way.
 *
 * Hench's runtime artifacts are deliberately not excluded: none of them live
 * under a PRD path, so the filter would be a no-op that only obscured the
 * question being asked.
 *
 * Returns repository-relative paths in git's order — empty when the PRD is
 * clean, when the directory is not a repository, or when git is unavailable.
 */
export async function listUncommittedPrdPaths(
  projectDir: string,
  deps: { listDirty?: (dir: string) => Promise<string[]> } = {},
): Promise<string[]> {
  const listDirty = deps.listDirty ?? listDirtyPaths;
  const lines = await listDirty(projectDir);
  if (lines.length === 0) return [];

  const repoPrefix = await repoRelativePrefix(projectDir);
  return lines
    .map(parsePorcelainPath)
    .filter((path) => matchesProjectPath(path, PRD_COMMIT_PATHS, repoPrefix));
}

/** The dirty working tree, split by who wrote each path. */
export interface DirtyPathPartition {
  /** Dirty paths hench itself writes — {@link PRD_COMMIT_PATHS}. */
  prd: string[];
  /** Everything else dirty: the agent's work and the operator's own edits. */
  other: string[];
  /**
   * Set when git could not be asked which deleted and untracked paths are
   * plain-mv moves ({@link foldPlainMoves}). A file moved into the PRD tree
   * with plain mv is then in `prd` as a new file, and the prompt must say so.
   */
  plainMovesUnchecked?: true;
}

/**
 * Split the dirty working tree into the PRD paths hench writes and everything
 * else, in one `git status`.
 *
 * The rollback prompt is the caller that needs this distinction, and it needs
 * it to be exact. It used to offer the whole dirty tree under the sentence
 * "hench's status writes from this run" and, since the default became Yes, a
 * bare Enter reverted every tracked change in the repository — including the
 * agent's finished source edits, which are not hench's to discard. Two of the
 * four paths in the prompt that surfaced this were the agent's work.
 *
 * Hench's own runtime artifacts are excluded, as everywhere else: they are not
 * anyone's work.
 *
 * A move made with plain `mv` reads as a deleted path and an untracked one
 * ({@link foldPlainMoves}); it is classified as the rename it is, so a source
 * file moved into the PRD tree is never listed or removed as a PRD write.
 */
export async function partitionDirtyPaths(
  projectDir: string,
  deps: { listDirty?: (dir: string) => Promise<string[]> } = {},
): Promise<DirtyPathPartition> {
  const listDirty = deps.listDirty ?? listDirtyPaths;
  const { lines, unchecked } = await foldPlainMoves(
    projectDir,
    await excludeHenchRuntimeArtifacts(await listDirty(projectDir), projectDir),
  );
  if (lines.length === 0) return { prd: [], other: [] };
  const flags: Pick<DirtyPathPartition, "plainMovesUnchecked"> = unchecked ? { plainMovesUnchecked: true } : {};

  const repoPrefix = await repoRelativePrefix(projectDir);
  let prdGroups: string[][] = [];
  const other: string[] = [];
  const protectedPaths = new Set<string>();
  for (const line of lines) {
    const path = parsePorcelainPath(line);
    const source = line.slice(0, 2).includes("R") ? porcelainSourcePath(line) : undefined;
    const endpoints = source === undefined ? [path] : [path, source];
    if (matchesPorcelainLine(line, PRD_COMMIT_PATHS, repoPrefix)) {
      // A wholly PRD rename must restore its deleted source as well as remove
      // its added target. Cross-boundary renames stay entirely in other.
      prdGroups.push(endpoints);
    } else {
      other.push(path);
      endpoints.forEach((p) => protectedPaths.add(p.toLowerCase()));
    }
  }
  // Even a literal Git pathspec recurses into directories. Restoring a deleted
  // PRD file at a protected rename's new parent would unstage and overwrite
  // that target. Keep overlapping groups together, including both endpoints
  // of an internal rename; propagate protection through any connected groups.
  // Compare conservatively without case: Git's literal pathspec can select
  // node.md while checkout replaces NODE.md/ on a case-insensitive filesystem.
  // Leaving a possible alias dirty is safer than deleting protected work;
  // retain the original spelling in the prompt and in rollback pathspecs.
  let changed: boolean;
  do {
    changed = false;
    prdGroups = prdGroups.filter((group) => {
      const overlaps = group.map((p) => p.toLowerCase()).some((p) => [...protectedPaths].some((protectedPath) =>
        p === protectedPath || p.startsWith(`${protectedPath}/`) || protectedPath.startsWith(`${p}/`),
      ));
      if (!overlaps) return true;
      other.push(group[0]!);
      group.forEach((p) => protectedPaths.add(p.toLowerCase()));
      changed = true;
      return false;
    });
  } while (changed);
  return { prd: [...new Set(prdGroups.flat())], other, ...flags };
}

/**
 * `lines` with each move made by plain `mv` (a ` D` source and a `??` target
 * that git's rename detection pairs) folded into one ` R source -> target`
 * line, so it is classified like a staged rename.
 *
 * Git pairs only paths in the index, so the untracked candidates are added
 * intent-to-add to a copy of the index and the copy is diffed against the
 * working tree; the real index is never written. A failure leaves `lines` as
 * they are and sets `unchecked`, so the caller can say the moves were not
 * looked for rather than claim they are kept.
 */
async function foldPlainMoves(projectDir: string, lines: string[]): Promise<{ lines: string[]; unchecked: boolean }> {
  const untracked = lines.filter((l) => l.startsWith("?? "));
  const deleted = lines.filter((l) => l.startsWith(" D "));
  if (untracked.length === 0 || deleted.length === 0) return { lines, unchecked: false };

  const pairs = await worktreeRenames(projectDir, deleted.map(parsePorcelainPath), untracked.map(parsePorcelainPath));
  if (pairs === null) return { lines, unchecked: true };
  let folded = lines;
  for (const { source, target } of pairs) {
    const from = folded.find((l) => l.startsWith(" D ") && parsePorcelainPath(l) === source);
    const to = folded.find((l) => l.startsWith("?? ") && parsePorcelainPath(l) === target);
    if (from === undefined || to === undefined) continue;
    const move = ` R ${quotePorcelainPath(source)} -> ${quotePorcelainPath(target)}`;
    folded = folded.filter((l) => l !== to).map((l) => (l === from ? move : l));
  }
  return { lines: folded, unchecked: false };
}

/**
 * The rename pairs git detects between `sources` (deleted) and `targets`
 * (untracked), or null when git could not be asked; see {@link foldPlainMoves}.
 *
 * No path goes on the command line, which Windows caps at 32,767 characters,
 * a few hundred repo-relative paths: the targets reach `git add` through a
 * NUL-separated pathspec file, and the diff takes no pathspec. Only the
 * intent-to-add entries and the working-tree deletions are rename candidates
 * in that diff anyway, and the result is filtered to `sources` and `targets`.
 */
async function worktreeRenames(projectDir: string, sources: string[], targets: string[]): Promise<RecoveryRename[] | null> {
  const timeout = 15_000;
  const indexPath = (await execStdout("git", ["rev-parse", "--git-path", "index"], { cwd: projectDir, timeout })).trim();
  if (!indexPath) return null;
  let scratch: string | undefined;
  try {
    scratch = mkdtempSync(join(tmpdir(), "hench-moves-"));
    const index = join(scratch, "index");
    copyFileSync(resolve(projectDir, indexPath), index);
    const env = { ...process.env, GIT_INDEX_FILE: index };
    const pathspecs = join(scratch, "targets");
    writeFileSync(pathspecs, targets.map((p) => `:(top,literal)${p}\0`).join(""));
    const added = await exec(
      "git",
      ["add", "--intent-to-add", `--pathspec-from-file=${pathspecs}`, "--pathspec-file-nul"],
      { cwd: projectDir, timeout, env },
    );
    if (added.exitCode !== 0) return null;
    const diff = await exec("git", ["diff", "--name-status", "-M", "-z"], { cwd: projectDir, timeout, env });
    if (diff.exitCode !== 0) return null;
    const fields = diff.stdout.split("\0");
    const pairs: RecoveryRename[] = [];
    for (let i = 0; i < fields.length; i++) {
      const status = fields[i]!;
      if (status.startsWith("R")) {
        pairs.push({ source: fields[i + 1]!, target: fields[i + 2]! });
        i += 2;
      } else if (status !== "") {
        i += status.startsWith("C") ? 2 : 1;
      }
    }
    const wanted = { sources: new Set(sources), targets: new Set(targets) };
    return pairs.filter(({ source, target }) => wanted.sources.has(source) && wanted.targets.has(target));
  } catch {
    return null;
  } finally {
    // A scanner holding the scratch index open on Windows fails the removal
    // (EBUSY, EPERM); a throw here would replace the result and fail the
    // rollback. A leftover in the temp directory is harmless.
    if (scratch) {
      try {
        rmSync(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      } catch {
        // Left for the OS to clean up.
      }
    }
  }
}

/** A path as porcelain v1 writes it, so a synthetic line parses like git's own. */
function quotePorcelainPath(path: string): string {
  if (!/[\s"\\\x00-\x1f]/.test(path)) return path;
  const escapes: Record<string, string> = { "\n": "\\n", "\r": "\\r", "\t": "\\t", '"': '\\"', "\\": "\\\\" };
  return `"${path.replace(/[\x00-\x1f"\\]/g, (c) => escapes[c] ?? `\\${c.charCodeAt(0).toString(8).padStart(3, "0")}`)}"`;
}

/**
 * Render a path list, truncated so it stays readable. Shared beyond this
 * module's own refusal messages by {@link promptRollbackConfirm} in
 * `shared.ts`, which lists the same kind of dirty paths in its revert prompt.
 */
export function renderPaths(paths: string[]): string {
  const shown = paths.slice(0, MAX_REPORTED_PATHS).map((p) => `  ${p}`);
  if (paths.length > MAX_REPORTED_PATHS) {
    shown.push(`  …and ${paths.length - MAX_REPORTED_PATHS} more`);
  }
  return shown.join("\n");
}

/**
 * The operator-owned PRD writes ({@link OPERATOR_PRD_PATHS}) still dirty in
 * `projectDir`'s working tree.
 *
 * In the common case — `rex init` gitignored the execution log — this is
 * empty: `git status --porcelain` never lists an ignored file, and a tracked
 * file cannot be ignored. It is non-empty exactly in the project this exists
 * for: one whose log predates the gitignore entry and is tracked, where every
 * completion modifies it, hench never stages it, and the gate discounts it —
 * so without a report it stayed silently dirty and the next autonomous run's
 * pre-run gate refused to start.
 */
export async function listOperatorOwnedPrdDirt(projectDir: string): Promise<string[]> {
  const lines = await listDirtyPaths(projectDir);
  if (lines.length === 0) return [];
  const repoPrefix = await repoRelativePrefix(projectDir);
  return lines
    .map(parsePorcelainPath)
    .filter((path) => matchesProjectPath(path, OPERATOR_PRD_PATHS, repoPrefix));
}

/**
 * Printed after a completion commit when {@link listOperatorOwnedPrdDirt}
 * found something — the log is never staged by hench, so silence here is what
 * turned a tracked log into a permanent pre-run-gate refusal.
 *
 * `rexDir` is required rather than defaulted. It used to fall back to `.rex`,
 * which on a `.ndx/` project printed a remedy naming a directory the operator
 * does not have: the advice was to gitignore a path that is never written, so
 * following it left the tree dirty and the next run still refused. Callers
 * pass {@link rexDirName}, which resolves the project's own layout.
 */
export function formatOperatorPrdLeftovers(paths: string[], rexDir: string): string {
  return (
    `note: ${paths.length} PRD bookkeeping file(s) hench never commits are uncommitted:\n` +
    `${renderPaths(paths)}\n` +
    `The execution log is yours to commit — or add ${rexDir}/execution-log*.jsonl to ` +
    `.gitignore (rex init does), so PRD writes stop dirtying the tree.`
  );
}

/**
 * Printed when a completed task's follow-up PRD "record" commit could not be
 * committed. The work itself is committed and the task stays completed — a
 * failed bookkeeping commit is a pending record, not a failed run — so the
 * message says exactly that, and the recovery commands are scoped to the
 * paths the record commit tried to stage, nothing wider: an unscoped
 * `git add`/`git commit` here would sweep whatever else the operator has in
 * flight, which is the same hazard the scoped completion commit exists to
 * avoid. The pathspec rides inline only when shell-inert; otherwise the
 * commands read the pathspec file (see {@link prepareRecoveryPathspecs}).
 *
 * @param paths Repository-relative, as in every other refusal.
 */
export function formatRecordCommitPending(
  paths: string[],
  taskId: string,
  error: string,
  files?: RecoveryPathspecs,
): string {
  const message = `chore(prd): commit PRD tree changes (task ${taskId} completed)`;
  const land = (repoPaths: string[], listFiles: RecoveryPathspecFiles | undefined): string => {
    const list = repoPaths.map((p) => pathFromProject(p, files?.projectPrefix));
    const mode = specMode(list, listFiles);
    if (mode.kind === "file") {
      return `Land the record once the cause is fixed (paths listed in ${mode.files.all}):\n` +
        `  git add --pathspec-from-file=${mode.files.all}\n` +
        `  git commit -m "${message}" --pathspec-from-file=${mode.files.all}`;
    }
    const pathspec = list.map(posixQuote).join(" ");
    const caveat = mode.kind === "posix" ? ` ${POSIX_ONLY_CAVEAT}` : "";
    return `Land the record once the cause is fixed${caveat}:\n` +
      `  git add -- ${pathspec}\n` +
      `  git commit -m "${message}" -- ${pathspec}`;
  };
  let commands: string;
  if (files && "renames" in files) {
    if (files.withheld) {
      commands = renameRecoveryNotice(files.renames);
    } else {
      const others = paths.filter((p) => !namesEndpoint(p, renameEndpoints(files.renames)));
      const pair = renderRenameCommit(files, `git commit -m "${message}"`);
      commands = others.length === 0 ? pair : `${land(others, files.others)}\n${pair}`;
    }
  } else {
    commands = land(paths, pathspecFiles(files));
  }
  return (
    `⚠ Work committed; record not committed: the PRD record commit for task ${taskId} failed.\n` +
    `  ${error}\n` +
    `The task stays completed and its code commits are intact. Still uncommitted:\n` +
    `${renderPaths(paths)}\n` +
    runFromProject(files) +
    commands
  );
}

/**
 * The subset of repository-relative `paths` no longer on disk, checked at print
 * time so the suggested commands match what git will accept: `git add` on a
 * missing untracked path is an error, and a deleted tracked one is recovered
 * with `git rm --cached` instead.
 */
export async function deletedAmong(projectDir: string, paths: string[]): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  const top = await execStdout("git", ["rev-parse", "--show-toplevel"], { cwd: projectDir, timeout: 15_000 });
  const root = top.trim() || projectDir;
  return new Set(paths.filter((p) => !existsSync(join(root, p))));
}

/**
 * A repository-relative path as a command run in the project folder names it:
 * `apps/example/src/a.ts` is `src/a.ts` there, and `shared/b.ts` is
 * `../../shared/b.ts`. Unchanged when the project is the repository root.
 *
 * Not git's `:/path`, which would work from any folder: Git Bash on Windows
 * may rewrite such an argument as a file system path.
 */
function pathFromProject(path: string, projectPrefix = ""): string {
  if (!projectPrefix) return path;
  const rel = posix.relative(`/${projectPrefix}`, `/${path}`) || ".";
  // `./` keeps a name that starts with a colon from reading as pathspec magic.
  return `${rel.startsWith(":") ? "./" : ""}${rel}${path.endsWith("/") ? "/" : ""}`;
}

/** The line before the commands of a nested project, whose paths hold only in its folder. */
function runFromProject(files: RecoveryPathspecs | undefined): string {
  if (!files?.projectPrefix || ("withheld" in files && files.withheld)) return "";
  return `Run these commands in the project folder, ${files.projectPrefix}\n`;
}

/**
 * Characters that mean nothing to POSIX shells, PowerShell, *and* cmd.exe. A
 * command line made only of these needs no quoting anywhere, so it is the one
 * form of inline pathspec that survives every shell an operator might paste
 * into. Everything else goes through a pathspec file instead of quoting: no
 * single scheme covers all three shells — single quotes are literal characters
 * to cmd.exe (`&` still splits, spaces still separate), the POSIX `'\''`
 * embedded-quote idiom is not PowerShell escaping (PowerShell doubles the
 * quote), and cmd.exe's `%VAR%` expansion cannot be escaped at all on an
 * interactive prompt.
 */
const SHELL_INERT = /^[A-Za-z0-9._/-]+$/;

interface RecoveryScope {
  /**
   * Where the project sits in its repository (`apps/example/`), set only for a
   * nested one: the commands then name paths from the project folder.
   */
  projectPrefix?: string;
}

/**
 * The pathspec files a refusal's recovery commands read, written by
 * {@link prepareRecoveryPathspecs}. Paths are relative to the project folder
 * and shell-inert, so they can appear on a command line unquoted.
 */
interface RecoveryPathspecFiles extends RecoveryScope {
  /** Every listed path — read by `git commit` and `git stash push`. */
  all: string;
  /** Only the still-existing paths — read by `git add`. Absent when it would equal `all`. */
  add?: string;
  /** Only the deleted paths — read by `git rm --cached`. Absent when nothing is deleted. */
  rm?: string;
}

/**
 * Recovery for a group holding renames. A rename lands only in a commit that
 * names both its endpoints: a one-endpoint commit lands just the deletion, and
 * `git add`, `git rm --cached` or `git stash` can fail on an endpoint or split
 * the pair. So each pair gets one pathspec commit naming both (it takes their
 * working-tree bytes, so an `RM` rename's later edit lands with it, and leaves
 * every other path's index entry alone), and the group's other paths keep
 * their ordinary commands.
 */
export interface RenameRecovery extends RecoveryScope {
  renames: RecoveryRename[];
  /** Pathspec files for the group's other paths, when their names need them. */
  others?: RecoveryPathspecFiles;
  /** Pathspec file listing every rename endpoint, when their names need one. */
  endpoints?: string;
  /**
   * A listed path overlaps an endpoint without naming one (a directory around
   * it), so no pathspec separates the pair from the rest: commands are withheld.
   */
  withheld?: boolean;
}

/** With neither files nor renames, the commands carry the paths inline. */
export type RecoveryPathspecs = RecoveryPathspecFiles | RenameRecovery | Required<RecoveryScope>;

function pathspecFiles(recovery: RecoveryPathspecs | undefined): RecoveryPathspecFiles | undefined {
  return recovery && "all" in recovery ? recovery : undefined;
}

function renameRecoveryNotice(renames: RecoveryRename[]): string {
  return "Automatic recovery commands are unavailable for this group because a listed path contains a rename's endpoint.\n" +
    "A one-endpoint commit can land only a deletion; remove/stash commands can fail or split the rename.\n" +
    "Review and recover both endpoints together, preserving unrelated staged and working-tree changes:\n" +
    renames.map(({ source, target }) => `  source: ${JSON.stringify(source)}\n  target: ${JSON.stringify(target)}`).join("\n");
}

function renameEndpoints(renames: readonly RecoveryRename[]): string[] {
  return [...new Set(renames.flatMap(({ source, target }) => [source, target]))];
}

/** Whether `path` names one of `endpoints`, compared without case or a trailing slash. */
function namesEndpoint(path: string, endpoints: readonly string[]): boolean {
  const a = path.toLowerCase().replace(/\/$/, "");
  return endpoints.some((e) => e.toLowerCase() === a);
}

/** Whether `path` names, contains or lies inside an endpoint. */
function overlapsEndpoint(path: string, endpoints: readonly string[]): boolean {
  const a = path.toLowerCase().replace(/\/$/, "");
  return endpoints.some((e) => {
    const b = e.toLowerCase();
    return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
  });
}

/**
 * The paired commit for a group's renames: one pathspec commit naming every
 * endpoint, and no `git add`, `git rm --cached` or `git stash` for them.
 */
function renderRenameCommit(recovery: RenameRecovery, commit: string): string {
  const endpoints = renameEndpoints(recovery.renames).map((p) => pathFromProject(p, recovery.projectPrefix));
  const lead = "Commit each rename with both its endpoints in one commit " +
    "(a one-endpoint commit or a stash would split it)";
  if (endpoints.every((p) => SHELL_INERT.test(p))) {
    return `${lead}:\n  ${commit} -- ${endpoints.join(" ")}`;
  }
  if (recovery.endpoints) {
    return `${lead}; the endpoints are listed in ${recovery.endpoints}:\n` +
      `  ${commit} --pathspec-from-file=${recovery.endpoints}`;
  }
  return `${lead} ${POSIX_ONLY_CAVEAT}:\n  ${commit} -- ${endpoints.map(posixQuote).join(" ")}`;
}

/**
 * One pathspec-file entry per line. `--pathspec-from-file` C-unquotes an
 * element wrapped in double quotes (the `core.quotePath` convention), so a
 * name that begins with `"` — or contains a line break, which would otherwise
 * split into two bogus entries — is C-quoted here to round-trip verbatim.
 */
function pathspecFileEntry(path: string): string {
  if (!path.startsWith('"') && !/[\r\n]/.test(path)) return path;
  const escaped = path
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r");
  return `"${escaped}"`;
}

/**
 * Prepare recovery: find every rename pair the listed paths touch, so its
 * commit names both endpoints ({@link RenameRecovery}), and write the
 * pathspec files the commands need. A display label alone is never enough to
 * scope a rename's recovery.
 *
 * In a project nested in its repository the result always carries
 * `projectPrefix`; the rest is as for a project at the root.
 *
 * Returns `undefined` when every path is {@link SHELL_INERT} (the commands can
 * carry the paths inline, unquoted, safely in every shell), when the file
 * references themselves would not be shell-inert (a hostile directory name
 * above the project), or when the write fails — the renderer then falls back
 * to POSIX-quoted inline paths with an explicit shell caveat.
 *
 * The files live under `.hench/recovery/`, which is a declared hench runtime
 * artifact (gitignored by `hench init`, discounted by both gates), so writing
 * them cannot itself dirty the tree the refusal is complaining about. A single
 * well-known set of names is overwritten each time rather than accumulating.
 */
export async function prepareRecoveryPathspecs(
  projectDir: string,
  paths: string[],
  deleted: ReadonlySet<string> = new Set(),
  knownRenames: readonly RecoveryRename[] = [],
): Promise<RecoveryPathspecs | undefined> {
  // Some callers retain only a display path (record/reset or a baseline-
  // filtered completion). Re-read the pairs before offering any mutations,
  // including when all names are shell-inert. Keep caller metadata too so a
  // later status snapshot cannot silently forget a previously observed pair.
  const renames = [...knownRenames, ...recoveryRenames(await listDirtyPaths(projectDir))]
    .filter(({ source, target }) => paths.some((path) => overlapsEndpoint(path, [source, target])))
    .filter((pair, index, pairs) => pairs.findIndex((p) => p.source === pair.source && p.target === pair.target) === index);
  const projectPrefix = await repoRelativePrefix(projectDir);
  const scope: RecoveryScope = projectPrefix ? { projectPrefix } : {};
  const fromProject = (p: string): string => pathFromProject(p, projectPrefix);
  const write = (list: string[]) =>
    writeRecoveryPathspecs(projectDir, list.map(fromProject), new Set([...deleted].map(fromProject)));
  if (renames.length === 0) {
    const files = write(paths);
    return files ? { ...files, ...scope } : projectPrefix ? { projectPrefix } : undefined;
  }

  // A stash of a rename's endpoints is never offered: the pair lands in one
  // commit naming both, and only the other paths keep the ordinary commands.
  const endpoints = renameEndpoints(renames);
  const others = paths.filter((p) => !namesEndpoint(p, endpoints));
  if (others.some((p) => overlapsEndpoint(p, endpoints))) return { renames, withheld: true, ...scope };
  const otherFiles = write(others);
  const endpointSpecs = endpoints.map(fromProject);
  const endpointFile = endpointSpecs.every((p) => SHELL_INERT.test(p))
    ? undefined
    : writeRecoveryPathspecFile(projectDir, "pathspec-renames.txt", endpointSpecs);
  return {
    renames,
    ...scope,
    ...(otherFiles ? { others: otherFiles } : {}),
    ...(endpointFile ? { endpoints: endpointFile } : {}),
  };
}

/**
 * Where the recovery pathspec files go, and how a command run in the project
 * folder names one; undefined when that name would not be shell-inert.
 */
function recoveryPathspecDir(
  projectDir: string,
): { recoveryDir: string; ref: (name: string) => string } | undefined {
  const recoveryDir = resolveHenchPaths(projectDir).recoveryDir;
  // `.hench/recovery` on the legacy layout, `.ndx/hench/recovery` on the new one.
  const recoveryRel = relative(projectDir, recoveryDir).split(sep).join("/");
  const ref = (name: string): string => `${recoveryRel}/${name}`;
  return SHELL_INERT.test(ref("pathspec.txt")) ? { recoveryDir, ref } : undefined;
}

const pathspecFileContent = (list: string[]): string => list.map(pathspecFileEntry).join("\n") + "\n";

/** Write one pathspec file; its reference, or undefined when it cannot be written safely. */
function writeRecoveryPathspecFile(projectDir: string, name: string, paths: string[]): string | undefined {
  const dir = recoveryPathspecDir(projectDir);
  if (!dir) return undefined;
  try {
    mkdirSync(dir.recoveryDir, { recursive: true });
    writeFileSync(join(dir.recoveryDir, name), pathspecFileContent(paths), "utf-8");
    return dir.ref(name);
  } catch {
    return undefined;
  }
}

/** The pathspec files for `paths`, named from the project folder, without renames; see {@link prepareRecoveryPathspecs}. */
function writeRecoveryPathspecs(
  projectDir: string,
  paths: string[],
  deleted: ReadonlySet<string>,
): RecoveryPathspecFiles | undefined {
  if (paths.length === 0 || paths.every((p) => SHELL_INERT.test(p))) return undefined;

  const dir = recoveryPathspecDir(projectDir);
  if (!dir) return undefined;
  const { recoveryDir, ref } = dir;

  const existing = paths.filter((p) => !deleted.has(p));
  const gone = paths.filter((p) => deleted.has(p));
  const content = pathspecFileContent;

  try {
    mkdirSync(recoveryDir, { recursive: true });
    const files: RecoveryPathspecFiles = { all: ref("pathspec.txt") };
    writeFileSync(join(recoveryDir, "pathspec.txt"), content(paths), "utf-8");
    if (gone.length > 0) {
      files.rm = ref("pathspec-rm.txt");
      writeFileSync(join(recoveryDir, "pathspec-rm.txt"), content(gone), "utf-8");
      if (existing.length > 0) {
        files.add = ref("pathspec-add.txt");
        writeFileSync(join(recoveryDir, "pathspec-add.txt"), content(existing), "utf-8");
      }
    }
    return files;
  } catch {
    return undefined;
  }
}

/**
 * Quote a pathspec entry for the POSIX-only fallback ({@link SpecMode}
 * `"posix"`). Single quotes because inside double quotes `$(…)` still
 * executes; the embedded quote uses the `'\''` close-escape-reopen idiom.
 * Never emitted without the caveat line naming the shells it is for.
 */
function posixQuote(path: string): string {
  if (SHELL_INERT.test(path)) return path;
  return `'${path.replace(/'/g, "'\\''")}'`;
}

type SpecMode =
  | { kind: "bare" }
  | { kind: "file"; files: RecoveryPathspecFiles }
  | { kind: "posix" };

/** How this message's commands carry their pathspecs. */
function specMode(paths: string[], files: RecoveryPathspecFiles | undefined): SpecMode {
  if (paths.every((p) => SHELL_INERT.test(p))) return { kind: "bare" };
  if (files) return { kind: "file", files };
  return { kind: "posix" };
}

/**
 * The caveat printed with POSIX-quoted inline paths — the fallback when a
 * pathspec file could not be written. Without it, pasting into cmd.exe treats
 * the quotes as literal characters and `&`/spaces split the command.
 */
const POSIX_ONLY_CAVEAT =
  "(quoted for POSIX shells such as bash — requote before pasting into PowerShell or cmd.exe)";

/**
 * Path-scoped recovery commands for a set of dirty paths.
 *
 * Every command is scoped to the exact listed paths — all of them, even when
 * the displayed list above truncates — because an unscoped
 * `git add`/`git commit`/`git stash` is how an unrelated in-flight change
 * gets swept into a hench commit (WM2048), and a partial pathspec would land
 * only part of the refused work. Deleted paths get `git rm --cached`.
 *
 * When every path is shell-inert the pathspec rides inline, unquoted — safe
 * verbatim in POSIX shells, PowerShell, and cmd.exe alike. Otherwise the
 * commands read a pathspec file (`--pathspec-from-file`, git ≥ 2.26): the
 * hostile names never touch a command line, so there is nothing for any shell
 * to expand or split.
 *
 * `setAside` controls the trailing `git stash push` alternative. It is right
 * for a refusal that wants the tree clean again, and wrong for one whose only
 * correct next step is to land the paths — stashing review repairs away from
 * the commit they belong to is how they stop existing as far as the next run
 * is concerned ({@link formatReviewRepairsUncommittedRefusal}).
 */
function renderRecoveryCommands(
  paths: string[],
  deleted: ReadonlySet<string>,
  files?: RecoveryPathspecs,
  opts: { setAside?: boolean; message?: string[] } = {},
): string {
  // One `-m` per paragraph. Callers pass only shell-inert text (ids, words), so double quotes hold in every shell.
  const commit = ["git commit", ...(opts.message ?? []).map((p) => `-m "${p}"`)].join(" ");
  const fromProject = (p: string): string => pathFromProject(p, files?.projectPrefix);
  const render = (list: string[], listFiles: RecoveryPathspecFiles | undefined): string =>
    renderPathCommands(list.map(fromProject), new Set([...deleted].map(fromProject)), listFiles, commit, {
      setAside: opts.setAside,
      nested: Boolean(files?.projectPrefix),
    });
  if (files && "renames" in files) {
    if (files.withheld) return renameRecoveryNotice(files.renames);
    const others = paths.filter((p) => !namesEndpoint(p, renameEndpoints(files.renames)));
    const pair = renderRenameCommit(files, commit);
    return runFromProject(files) + (others.length === 0 ? pair : `${render(others, files.others)}\n${pair}`);
  }
  return runFromProject(files) + render(paths, pathspecFiles(files));
}

/** {@link renderRecoveryCommands} for paths, named from the project folder, that hold no rename endpoint. */
function renderPathCommands(
  paths: string[],
  deleted: ReadonlySet<string>,
  files: RecoveryPathspecFiles | undefined,
  commit: string,
  opts: { setAside?: boolean; nested?: boolean },
): string {
  const { setAside = true, nested = false } = opts;
  const existing = paths.filter((p) => !deleted.has(p));
  const gone = paths.filter((p) => deleted.has(p));
  const mode = specMode(paths, files);

  const lines: string[] = [];
  if (mode.kind === "file") {
    lines.push(
      `To keep the work, commit exactly these paths (listed in ${mode.files.all} — ` +
        `their names contain shell metacharacters, so git reads them from the file):`,
    );
    if (existing.length > 0) {
      lines.push(`  git add --pathspec-from-file=${mode.files.add ?? mode.files.all}`);
    }
    if (gone.length > 0) {
      // In a subfolder git refuses `rm --pathspec-from-file` outright (it adds
      // the folder as a pathspec of its own); `add -u` stages the same deletion.
      const unlist = nested ? "git add -u" : "git rm --cached";
      lines.push(`  ${unlist} --pathspec-from-file=${mode.files.rm ?? mode.files.all}`);
    }
    lines.push(`  ${commit} --pathspec-from-file=${mode.files.all}`);
    if (setAside) {
      lines.push("Or set them aside:");
      lines.push(`  git stash push --pathspec-from-file=${mode.files.all}`);
    }
    return lines.join("\n");
  }

  const spec = (list: string[]): string => list.map(posixQuote).join(" ");
  lines.push(
    mode.kind === "posix"
      ? `To keep the work, commit exactly these paths ${POSIX_ONLY_CAVEAT}:`
      : "To keep the work, commit exactly these paths:",
  );
  if (existing.length > 0) lines.push(`  git add -- ${spec(existing)}`);
  if (gone.length > 0) lines.push(`  git rm --cached -- ${spec(gone)}`);
  lines.push(`  ${commit} -- ${spec(paths)}`);
  if (setAside) {
    lines.push("Or set them aside:");
    lines.push(`  git stash push -- ${spec(paths)}`);
  }
  return lines.join("\n");
}

/**
 * The message recorded on `run.error` and printed when a completion is
 * refused. Names every path, because the whole failure mode was work
 * disappearing without anyone being told which work — and suggests only
 * commands scoped to those paths ({@link renderRecoveryCommands}).
 */
export function formatUncommittedWorkRefusal(
  paths: string[],
  deleted: ReadonlySet<string> = new Set(),
  files?: RecoveryPathspecs,
): string {
  return (
    `⚠ Refusing to mark this task completed: ${paths.length} path(s) of its work are still uncommitted.\n` +
    `${renderPaths(paths)}\n` +
    `Nothing was discarded. Land the work, then re-run the task.\n` +
    renderRecoveryCommands(paths, deleted, files)
  );
}

/**
 * What git ignored before the run and shows now ({@link describeUnignored}),
 * and what to do about it. No `git add` command: these may be private, and
 * hench committed none of them.
 */
export function formatUnignored(entries: readonly string[]): string {
  return (
    `${entries.length} path(s) git ignored before the run now show as uncommitted. Hench committed none of them:\n` +
    `${renderPaths([...entries])}\n` +
    `Put the ignore rule back, or a moved file where it was (unstage them if they are staged), or commit them yourself if they belong ` +
    `in the repository. Then complete the task.`
  );
}

/** Why hench staged nothing by itself: it does not know what git ignored before the run. */
export function formatIgnoredUnknown(reason: string): string {
  return (
    `Hench could not tell which files git ignored before the run, so it staged nothing by itself. ` +
    `Check that no private file is among these paths before you commit them.\n  ${reason}`
  );
}

/**
 * The refusal when files git ignored before the run are visible: the task's
 * own uncommitted work first, as {@link formatUncommittedWorkRefusal} has it,
 * then those files apart.
 */
export function formatUnignoredRefusal(
  entries: readonly string[],
  paths: string[],
  deleted: ReadonlySet<string> = new Set(),
  files?: RecoveryPathspecs,
): string {
  return paths.length === 0
    ? `⚠ Refusing to mark this task completed: ${formatUnignored(entries)}`
    : `${formatUncommittedWorkRefusal(paths, deleted, files)}\n\n${formatUnignored(entries)}`;
}

/**
 * The refusal for the one case where the *work* landed and only the review
 * repairs did not (GitHub #483).
 *
 * With `hench.autoCommit` false the repairs are normally swept into the commit
 * prompt's `git commit -F`. When the executor commits its own work and writes
 * no `.hench-commit-msg.txt`, that prompt never runs, so hench tries to commit
 * the repairs itself — and this is what it prints when that attempt failed.
 *
 * It differs from {@link formatUncommittedWorkRefusal} in the two ways that
 * matter to whoever reads it:
 *
 * - It names the cause, because "N path(s) of its work are still uncommitted"
 *   sends the reader looking for work the agent forgot to commit, when in fact
 *   the agent committed everything and a *later* step failed.
 * - It does not say to re-run, and it does not offer `git stash`. The task's
 *   own work is already in history; re-running would redo a finished task, and
 *   stashing the repairs would drop the review's fixes on the floor. The only
 *   correct ending is to land these paths and mark the task completed, so those
 *   are the two commands it gives.
 */
export function formatReviewRepairsUncommittedRefusal(
  paths: string[],
  cause: string,
  taskId: string,
  deleted: ReadonlySet<string> = new Set(),
  files?: RecoveryPathspecs,
): string {
  return (
    `⚠ Refusing to mark this task completed: review repairs uncommitted — ` +
    `the executor committed without a message file, so no commit prompt followed, ` +
    `and hench could not commit the repairs itself.\n` +
    `  ${cause}\n` +
    `The task's own work is committed; only these ${paths.length} path(s) are loose:\n` +
    `${renderPaths(paths)}\n` +
    `Nothing was discarded. Land them, then mark the task completed — do not re-run it.\n` +
    `${renderRecoveryCommands(paths, deleted, files, { setAside: false })}\n` +
    `  ndx rex update ${taskId} --status=completed`
  );
}

/**
 * The run error when a failure follows a v2 completion that applied its change
 * and hench keeps the completion rather than reopen the change (decision
 * S1-Q2). The task stays completed, so it says not to re-run and offers no
 * `git stash`: the only correct ending is to land every listed path, under
 * the task's N-DX-Item trailer so rex ties the commit to the task.
 */
export function formatAppliedCompletionKept(opts: {
  cause: string;
  changeId: string;
  taskId: string;
  paths: string[];
  deleted?: ReadonlySet<string>;
  files?: RecoveryPathspecs;
  /** Paths dirty before the run started: named, never committed by the commands. */
  preRun?: string[];
  /** What git ignored before the run and shows now: as `preRun`. */
  unignored?: readonly string[];
}): string {
  const { cause, changeId, taskId, paths, deleted = new Set(), files, preRun = [], unignored = [] } = opts;
  const head =
    `⚠ Completion kept: Change ${changeId} was applied to the product layer when this task completed, ` +
    `and an applied change is never reopened. The task stays completed; the run failed.\n` +
    `  ${cause}\n`;
  const aside =
    (preRun.length === 0
      ? ""
      : `\nAlready dirty before the run, not part of this task (${preRun.length} path(s), left out of the commands above):\n` +
        renderPaths(preRun)) +
    (unignored.length === 0
      ? ""
      : `\nIgnored by git before the run (${unignored.length} path(s), left out of the commands above):\n` +
        renderPaths([...unignored]));
  if (paths.length === 0) return head + "Nothing of this task is left uncommitted." + aside;
  return (
    head +
    `Still uncommitted (${paths.length} path(s)):\n` +
    `${renderPaths(paths)}\n` +
    `Nothing was discarded. Land them once the cause is fixed — do not re-run the task:\n` +
    renderRecoveryCommands(paths, deleted, files, {
      setAside: false,
      message: [`Land the work of task ${taskId}`, `N-DX-Item: ${taskId}`],
    }) +
    aside
  );
}

/**
 * The message printed when a loop refuses to start the next task because the
 * previous one's output is still in the tree.
 *
 * Starting anyway is what turned one leaked task into a tangle of three: the
 * next task's diff, review and commit all include files it never wrote.
 */
export function formatLoopRefusal(
  paths: string[],
  deleted: ReadonlySet<string> = new Set(),
  files?: RecoveryPathspecs,
  /** The previous run's {@link RunUnignored}; `paths` holds none of its files. */
  unignored?: RunUnignored,
): string {
  const apart = [
    ...(unignored?.paths.length ? [formatUnignored(describeUnignored(unignored))] : []),
    ...(unignored?.unknown !== undefined ? [formatIgnoredUnknown(unignored.unknown)] : []),
  ].join("\n\n");
  if (paths.length === 0) return `⚠ Stopping the loop: ${apart}`;
  return (
    `⚠ Stopping the loop: ${paths.length} path(s) from the previous task are still uncommitted.\n` +
    `${renderPaths(paths)}\n` +
    `Starting another task would fold them into its commit.\n` +
    `${renderRecoveryCommands(paths, deleted, files)}\n` +
    `Then re-run.` +
    (apart ? `\n\n${apart}` : "")
  );
}

/**
 * The message printed when `--reset-deferred` resets tasks but declines to
 * commit the reset, because the PRD tree was already carrying uncommitted
 * changes that the commit could not have excluded.
 *
 * It names them because the consequence — the pre-run gate refusing the run a
 * moment later — otherwise looks like `--reset-deferred` not working.
 */
export function formatResetDeferredCommitSkipped(
  paths: string[],
  deleted: ReadonlySet<string> = new Set(),
  files?: RecoveryPathspecs,
): string {
  return (
    `⚠ Reset applied but not committed: ${paths.length} PRD path(s) were already uncommitted before it.\n` +
    `${renderPaths(paths)}\n` +
    `Committing would fold that work into hench's own "reset deferred/failing task(s)" commit. ` +
    `The pre-run gate will refuse the run until it is dealt with.\n` +
    renderRecoveryCommands(paths, deleted, files)
  );
}

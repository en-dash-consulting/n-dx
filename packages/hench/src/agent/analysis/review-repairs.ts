/**
 * Review-repair tracking — which files the adversarial review pass (or the
 * quick review's fix session) changed, and the commit that keeps those
 * changes from being orphaned.
 *
 * On the autoCommit path the executor commits its own work *before* the
 * review pass runs, the reviewer is barred from committing, and the
 * completion-metadata commit stages only `.rex/prd_tree` — so a repair the
 * reviewer applies in-session is owned by nobody and gets swept into
 * whatever commit happens next (observed live in run 4b4526c5). The fix is
 * to bracket the reviewer spawn with working-tree snapshots, diff them to
 * find exactly what the reviewer changed — never pre-existing user dirt —
 * and commit precisely those paths with run-scoped trailers.
 *
 * The snapshot hashes file *content* (a symlink's target text), plus the
 * executable bit git records, rather than trusting `git status`
 * alone: a file that was already dirty before the reviewer ran and stayed
 * byte-identical must not be attributed to the review.
 *
 * @module hench/agent/analysis/review-repairs
 */

import { createHash } from "node:crypto";
import { lstat, readFile, readdir, readlink } from "node:fs/promises";
import { join } from "node:path";
import { exec, execStdout } from "../../process/exec.js";
import { execCheckedGit, execGitMutation } from "../../process/git-mutation.js";
import { checkRunGitOrigin, type RunGitOrigin } from "../../process/git-origin.js";

const GIT_TIMEOUT = 30_000;
/** Longer git output (a status, a listing, a diff of one file) fails rather than arriving cut. */
export const GIT_MAX_BUFFER = 64 * 1024 * 1024;

/** Sentinel hash for a path that is listed as dirty but unreadable (deleted). */
const ABSENT = "<absent>";

/** Dirty working-tree paths (repo-relative) mapped to a content hash. */
export type DirtySnapshot = Map<string, string>;

/** What git printed. Throws when git fails, times out or prints more than the buffer holds. */
export async function readGit(
  cwd: string,
  args: string[],
  extra: { timeout?: number; env?: NodeJS.ProcessEnv; input?: string } = {},
): Promise<string> {
  const result = await exec("git", args, { cwd, timeout: GIT_TIMEOUT, maxBuffer: GIT_MAX_BUFFER, ...extra });
  if (!result.launched || result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim() || result.error?.message || `exit ${result.exitCode}`}`);
  }
  return result.stdout;
}

/** The commit HEAD is at, or undefined when the repository has none yet. Throws when git cannot say. */
export async function readHead(projectDir: string): Promise<string | undefined> {
  const result = await exec("git", ["rev-parse", "--verify", "-q", "HEAD"], { cwd: projectDir, timeout: GIT_TIMEOUT });
  const head = result.stdout.trim();
  if (result.launched && result.exitCode === 0 && head) return head;
  // A branch with no commit and a broken one both exit 1 here. Asked about the ref, git fails or warns for the broken one.
  if (result.launched && result.exitCode === 1) {
    const ref = (await readGit(projectDir, ["symbolic-ref", "HEAD"])).trim();
    const listed = await exec("git", ["for-each-ref", ref], { cwd: projectDir, timeout: GIT_TIMEOUT });
    if (listed.launched && listed.exitCode === 0 && !listed.stdout.trim() && !listed.stderr.trim()) return undefined;
  }
  throw new Error(`git could not read HEAD: ${result.stderr.trim() || result.error?.message || `exit ${result.exitCode}`}`);
}

/**
 * Which paths git ignores now, as a test on repository-relative paths: an
 * ignored file, or anything in an ignored folder.
 *
 * `git status`, not `git ls-files -o -i --directory`: that also lists a folder
 * that is empty or holds only ignored files, and a new file there is not ignored.
 * An empty ignored folder is left out: it hides nothing, and what is in it later is new.
 */
export async function readIgnored(projectDir: string): Promise<(path: string) => boolean> {
  const raw = await readGit(projectDir, ["status", "--porcelain=v1", "-z", "--ignored=matching", "--untracked-files=all", "--no-renames"]);
  const root = (await readGit(projectDir, ["rev-parse", "--show-toplevel"])).trim();
  const ignored = raw.split("\0").filter((entry) => entry.startsWith("!! ")).map((entry) => entry.slice(3));
  const exact = new Set(ignored);
  const folders: string[] = [];
  for (const path of ignored.filter((entry) => entry.endsWith("/"))) {
    // A folder that cannot be read may hold anything, so it counts as ignored.
    const empty = await readdir(join(root, path)).then((names) => names.length === 0, () => false);
    if (empty) exact.delete(path);
    else folders.push(path);
  }
  return (path) => exact.has(path) || folders.some((folder) => path.startsWith(folder));
}

/**
 * Snapshot every dirty path in the working tree (tracked modifications,
 * deletions, and untracked files — `--untracked-files=all` so new files
 * inside untracked directories are listed individually) with a content hash.
 *
 * Keys are repository-relative, as porcelain v1 prints them whatever the
 * cwd, so each file is read from the repository root: in a project nested
 * inside its repository, `projectDir` + key names a file that does not exist.
 *
 * @throws when git cannot report the whole tree: a failed status is not a clean one.
 */
export async function snapshotDirtyState(
  projectDir: string,
  timeout = GIT_TIMEOUT,
): Promise<DirtySnapshot> {
  const [raw, top, fileMode] = await Promise.all([
    // Without rename detection a rename is a deletion and a new file, so both of its paths are recorded.
    readGit(projectDir, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"], { timeout }),
    readGit(projectDir, ["rev-parse", "--show-toplevel"], { timeout }),
    // Unset reads as true, git's default; only an explicit false turns it off.
    execStdout("git", ["config", "--bool", "core.fileMode"], { cwd: projectDir, timeout }).catch(() => ""),
  ]);
  const root = top.trim();
  const trackMode = fileMode.trim() !== "false";

  const paths = raw.split("\0").filter((entry) => entry.length >= 4).map((entry) => entry.slice(3));

  const snapshot: DirtySnapshot = new Map();
  for (const path of paths) {
    snapshot.set(path, await hashEntry(join(root, path), trackMode));
  }
  return snapshot;
}

/** Repository-relative paths the commits from `from` to `to` changed. */
export async function committedPaths(
  projectDir: string,
  from: string,
  to: string,
  timeout = GIT_TIMEOUT,
): Promise<string[]> {
  const out = await execCheckedGit(projectDir, ["diff", "--name-only", "-z", "--no-renames", from, to], timeout);
  return out.stdout.split("\0").filter(Boolean);
}

/** A repository-relative path as a pathspec git reads from the root, as itself, from any cwd. */
export function repoPathspec(path: string): string {
  return `:(top,literal)${path}`;
}

/**
 * The pathspecs that can stage and commit repository-relative `paths`.
 *
 * - `add`: paths on disk or in the index. A removed file git still tracks
 *   stays, so its deletion is staged.
 * - `tracked`: those of `add` in the index, for {@link stageRepairs}.
 * - `commit`: those, plus paths only in `HEAD` (a deletion already staged).
 *
 * A path in none of them (an untracked file that was created and removed
 * again) has nothing to stage or commit, and git refuses a pathspec that
 * matches nothing, failing the whole command; it is left out of both.
 */
export async function repairPathspecs(
  projectDir: string,
  paths: readonly string[],
  timeout = GIT_TIMEOUT,
): Promise<{ add: string[]; tracked: string[]; commit: string[] }> {
  if (paths.length === 0) return { add: [], tracked: [], commit: [] };
  const root = (await execStdout("git", ["rev-parse", "--show-toplevel"], { cwd: projectDir, timeout })).trim() || projectDir;
  const add: string[] = [];
  const tracked: string[] = [];
  const commit: string[] = [];
  for (const path of paths) {
    const spec = repoPathspec(path);
    const indexed = (await execStdout("git", ["ls-files", "--", spec], { cwd: projectDir, timeout })).trim() !== "";
    if (indexed) tracked.push(spec);
    if (indexed || (await hashEntry(join(root, path), false)) !== ABSENT) {
      add.push(spec);
      commit.push(spec);
      continue;
    }
    const inHead = await execStdout("git", ["ls-tree", "-r", "--name-only", "--full-tree", "HEAD", "--", path], { cwd: projectDir, timeout })
      .then((out) => out.trim() !== "", () => false);
    if (inHead) commit.push(spec);
  }
  return { add, tracked, commit };
}

/**
 * Stage what {@link repairPathspecs} says to add. Tracked files go by `-u`:
 * a plain `git add` refuses one in an ignored folder, such as a committed build.
 */
export async function stageRepairs(
  projectDir: string,
  specs: { add: readonly string[]; tracked: readonly string[] },
  timeout = GIT_TIMEOUT,
): Promise<void> {
  const untracked = specs.add.filter((spec) => !specs.tracked.includes(spec));
  if (specs.tracked.length > 0) await execGitMutation(projectDir, ["add", "-u", "--", ...specs.tracked], timeout);
  if (untracked.length > 0) await execGitMutation(projectDir, ["add", "-A", "--", ...untracked], timeout);
}

/**
 * A working-tree entry as git stores it: a symlink by its target text, never
 * followed (so a link whose target does not exist is still there), and a file
 * by its bytes, plus `+x` when `trackMode` is set and the owner's execute bit,
 * the one git records, is on.
 */
async function hashEntry(absPath: string, trackMode: boolean): Promise<string> {
  try {
    const entry = await lstat(absPath);
    if (entry.isSymbolicLink()) {
      // The target's bytes, as git stores them: decoded, distinct invalid UTF-8 would collide.
      return `link:${createHash("sha256").update(await readlink(absPath, { encoding: "buffer" })).digest("hex")}`;
    }
    const hash = createHash("sha256").update(await readFile(absPath)).digest("hex");
    return trackMode && (entry.mode & 0o100) !== 0 ? `${hash}+x` : hash;
  } catch {
    return ABSENT;
  }
}

/**
 * Paths whose dirty state changed between two snapshots: modified content,
 * newly dirty, or cleaned up (deleted, or reverted to HEAD content — those
 * stage to nothing and fall out at commit time).
 */
export function diffDirtyState(before: DirtySnapshot, after: DirtySnapshot): string[] {
  const changed = new Set<string>();
  for (const [path, hash] of after) {
    if (before.get(path) !== hash) changed.add(path);
  }
  for (const path of before.keys()) {
    if (!after.has(path)) changed.add(path);
  }
  return [...changed];
}

export interface CommitReviewRepairsOptions {
  /** Repo-relative paths the review pass changed. */
  paths: string[];
  /** Run whose review produced the repairs; referenced in the subject line. */
  runId: string;
  /** Task the run executed; referenced in the trailer block. */
  taskId: string;
  /** Co-authorship trailer line, supplied by the caller to avoid a lifecycle import. */
  trailer: string;
  /**
   * What the paths are, for the subject line and the `N-DX:` trailer.
   * Default: the review pass's repairs.
   */
  source?: { subject: string; provenance: string };
  /**
   * Checkout the run started in. When the working tree has since moved to
   * another branch or worktree this commit is refused. Omitted means there is
   * nothing to enforce (non-git project, or a run record predating the field).
   */
  origin?: RunGitOrigin;
  timeout?: number;
}

/**
 * Commit exactly the given paths as the review pass's repair commit.
 *
 * Uses a pathspec commit (`git commit -- <paths>`) so content staged by
 * anything else stays staged and out of this commit. Returns the new commit
 * hash, or undefined when the paths held nothing to commit (e.g. the only
 * "change" was a dirty file reverted back to HEAD content).
 */
export async function commitReviewRepairs(
  projectDir: string,
  opts: CommitReviewRepairsOptions,
): Promise<string | undefined> {
  const { paths, runId, taskId, trailer, origin, timeout = GIT_TIMEOUT } = opts;
  const source = opts.source ?? { subject: "apply adversarial-review repairs", provenance: "review-pass repairs" };
  if (paths.length === 0) return undefined;

  // Checked before anything is staged so a refusal leaves the tree untouched.
  // Thrown rather than returned: the caller already reports a failed repair
  // commit and tells the operator the files are still in the working tree.
  const drift = checkRunGitOrigin(projectDir, origin);
  if (drift) {
    throw new Error(`refusing to commit review repairs — ${drift}`);
  }

  const head = (
    await execStdout("git", ["rev-parse", "HEAD"], { cwd: projectDir, timeout })
  ).trim();

  // The paths are repository-relative; a nested project's cwd would read them
  // from the wrong place, and a removed untracked file matches nothing.
  const specs = await repairPathspecs(projectDir, paths, timeout);
  if (specs.commit.length === 0) return undefined;
  await stageRepairs(projectDir, specs, timeout);
  const stagedPaths = await execCheckedGit(
    projectDir,
    ["diff", "--cached", "--name-only", "--", ...specs.commit],
    timeout,
  );
  if (!stagedPaths.stdout.trim()) return undefined;

  await execGitMutation(
    projectDir,
    [
      "commit",
      "-m",
      `fix(review): ${source.subject} (run ${runId})`,
      "-m",
      `N-DX: ${source.provenance} (task ${taskId})\nN-DX-Item: ${taskId}\n${trailer}`,
      "--",
      ...specs.commit,
    ],
    timeout,
  );

  const newHead = (
    await execStdout("git", ["rev-parse", "HEAD"], { cwd: projectDir, timeout })
  ).trim();
  return newHead && newHead !== head ? newHead : undefined;
}

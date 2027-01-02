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

import { join } from "node:path";
import { execStdout } from "../../process/exec.js";
import { execCheckedGit, execGitMutation } from "../../process/git-mutation.js";
import { checkRunGitOrigin, type RunGitOrigin } from "../../process/git-origin.js";
import { hashEntry, readTreeFacts, repairPathspecs } from "../../process/tree-files.js";
import { commitAndSettle } from "../../process/unsaved-commits.js";
import { commitTimeout } from "../../process/unsaved-start.js";
import type { UnsavedFile } from "../../schema/index.js";

const GIT_TIMEOUT = 30_000;

/** Dirty working-tree paths (repo-relative) mapped to a content hash. */
export type DirtySnapshot = Map<string, string>;

/**
 * Snapshot every dirty path in the working tree (tracked modifications,
 * deletions, and untracked files — `--untracked-files=all` so new files
 * inside untracked directories are listed individually) with a content hash.
 *
 * Keys are repository-relative, as porcelain v1 prints them whatever the
 * cwd, so each file is read from the repository root: in a project nested
 * inside its repository, `projectDir` + key names a file that does not exist.
 */
export async function snapshotDirtyState(
  projectDir: string,
  timeout = GIT_TIMEOUT,
): Promise<DirtySnapshot> {
  const [raw, { root, trackMode }] = await Promise.all([
    // Without rename detection a rename is a deletion and a new file, so both of its paths are recorded.
    execStdout("git", ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"], { cwd: projectDir, timeout }),
    readTreeFacts(projectDir, timeout),
  ]);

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
  /** Files that were unsaved before the run: one a commit hook adds is taken out again. */
  unsavedBefore?: readonly UnsavedFile[];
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
  if (specs.add.length > 0) await execGitMutation(projectDir, ["add", "-A", "--", ...specs.add], timeout);
  const stagedPaths = await execCheckedGit(
    projectDir,
    ["diff", "--cached", "--name-only", "--", ...specs.commit],
    timeout,
  );
  if (!stagedPaths.stdout.trim()) return undefined;

  await commitAndSettle(projectDir, async (handOver) => execGitMutation(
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
    opts.timeout ?? commitTimeout(projectDir),
    undefined,
    await handOver({ paths: specs.commit }),
  ), opts.unsavedBefore ?? [], { own: paths });

  const newHead = (
    await execStdout("git", ["rev-parse", "HEAD"], { cwd: projectDir, timeout })
  ).trim();
  return newHead && newHead !== head ? newHead : undefined;
}

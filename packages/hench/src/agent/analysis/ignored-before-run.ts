/**
 * What git ignored before a run, so hench never stages, commits or deletes
 * such a file after the run's work takes the rule away.
 *
 * Read once, before the agent starts ({@link readIgnoredBeforeRun}). Later a
 * removed rule leaves no trace: `git status` shows the person's private file
 * as one more new file.
 *
 * @module hench/agent/analysis/ignored-before-run
 */

import { isHenchRuntimeArtifact, repoRelativePrefix } from "../../store/artifacts.js";
import type { RunUnignored } from "../../schema/index.js";
import { exec } from "../../process/exec.js";
import { readIgnored, type IgnoredPaths } from "./ignored-paths.js";
import { readGit } from "./review-repairs.js";

/** What git ignored before the run, or why that is not known. */
export type IgnoredBeforeRun = IgnoredPaths | { unavailable: string };

/** One checked read, before the agent starts. Undefined outside git, where there is nothing to guard. */
export async function readIgnoredBeforeRun(projectDir: string): Promise<IgnoredBeforeRun | undefined> {
  try {
    return await readIgnored(projectDir);
  } catch (err) {
    const inside = await exec("git", ["rev-parse", "--git-dir"], {
      cwd: projectDir, timeout: 15_000, env: { ...process.env, LC_ALL: "C" },
    });
    // Only git's own answer counts; "(or any" is what it says when no folder above is a repository either.
    if (inside.launched && /not a git repository \(or any/.test(inside.stderr)) return undefined;
    return { unavailable: (err as Error).message };
  }
}

/** `paths` hench may stage: none git ignored before the run, and none at all when that is not known. */
export function stageable(paths: readonly string[], before: IgnoredBeforeRun | undefined): string[] {
  if (!before) return [...paths];
  if ("unavailable" in before) return [];
  return paths.filter((path) => !before.wasIgnored(path));
}

/**
 * What git ignored before the run and shows as uncommitted now, staged or not.
 * Hench's own runtime files are left out: nothing stages them. Undefined when
 * there is nothing to say; `unknown` when either read failed.
 */
export async function readUnignored(
  projectDir: string,
  before: IgnoredBeforeRun | undefined,
): Promise<RunUnignored | undefined> {
  if (!before) return undefined;
  if ("unavailable" in before) return { paths: [], unknown: before.unavailable };
  const list = () => readGit(projectDir, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"]);
  try {
    // Once more after a failure: not knowing costs the task its completion.
    const status = await list().catch(list);
    const repoPrefix = await repoRelativePrefix(projectDir);
    const visible = status.split("\0").filter(Boolean).map((entry) => entry.slice(3))
      .filter((path) => !isHenchRuntimeArtifact(path, repoPrefix));
    const paths = before.name(visible);
    return paths.length > 0 ? { paths } : undefined;
  } catch (err) {
    return { paths: [], unknown: (err as Error).message };
  }
}

/** Those of `paths` that none of `unignored` covers. */
export function withoutUnignored(paths: readonly string[], unignored: RunUnignored | undefined): string[] {
  const names = unignored?.paths ?? [];
  // A nested repository is `dir/` while untracked and `dir` once added.
  return paths.filter((path) => !names.some((name) =>
    path === name || (name.endsWith("/") && `${path}/`.startsWith(name))));
}

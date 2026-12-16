/**
 * Where a directory sits in its repository, and the id `ndx start` would
 * register it under — so registering from the desktop and from the CLI land on
 * the same project instead of two.
 *
 * Twins of `resolveRepo`, `loadProjectName`, `slugifyProjectId`,
 * `isReservedProjectId` and `deriveProjectId` in packages/core/web.js. Core
 * asks git; this reads the `.git` entry directly so the desktop needs no child
 * process: a `.git` directory is the main worktree, a `.git` file
 * (`gitdir: …`) is a linked worktree whose `commondir` names the shared git
 * directory, and the main worktree is that directory's parent. A repository
 * using `core.worktree` or `GIT_DIR` tricks is not followed; it registers
 * under its checkout root.
 *
 * The rex directory is the layout resolver's decision (packages/core/layout.js
 * `resolveLayout`): `.ndx/rex` when `.ndx/` is a directory, else `.rex`. This
 * file is on tests/e2e/layout-literal-policy.test.js's allow-list for that.
 */

import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

export interface Checkout {
  /** The main worktree: what the hub registers once per repository. */
  repoRoot: string;
  /** The checkout root containing the directory. */
  worktree: string;
  /** `remote.origin.url`, or null. */
  remoteUrl: string | null;
}

function realpathOrSelf(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

function statOf(path: string) {
  return statSync(path, { throwIfNoEntry: false });
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf-8");
  } catch {
    return null;
  }
}

/** `url` under `[remote "origin"]` in a git config file. */
export function originUrlFromConfig(config: string): string | null {
  let inOrigin = false;
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("[")) {
      inOrigin = /^\[remote\s+"origin"\]$/.test(line);
      continue;
    }
    if (!inOrigin) continue;
    const match = /^url\s*=\s*(.+)$/.exec(line);
    if (match) return match[1].trim() || null;
  }
  return null;
}

export function locateCheckout(dir: string): Checkout {
  const start = resolve(dir);
  for (let current = start; ; current = dirname(current)) {
    const dotGit = join(current, ".git");
    const stat = statOf(dotGit);
    if (stat?.isDirectory()) {
      const worktree = realpathOrSelf(current);
      return { repoRoot: worktree, worktree, remoteUrl: originUrlFromConfig(readText(join(dotGit, "config")) ?? "") };
    }
    if (stat?.isFile()) {
      const worktree = realpathOrSelf(current);
      const pointer = /^gitdir:\s*(.+)$/m.exec(readText(dotGit) ?? "")?.[1]?.trim();
      if (!pointer) return { repoRoot: worktree, worktree, remoteUrl: null };
      const gitDir = isAbsolute(pointer) ? pointer : resolve(current, pointer);
      const common = readText(join(gitDir, "commondir"))?.trim();
      const commonDir = common ? (isAbsolute(common) ? common : resolve(gitDir, common)) : gitDir;
      const remoteUrl = originUrlFromConfig(readText(join(commonDir, "config")) ?? "");
      const repoRoot = basename(commonDir) === ".git" ? realpathOrSelf(dirname(commonDir)) : worktree;
      return { repoRoot, worktree, remoteUrl };
    }
    if (dirname(current) === current) break;
  }
  const self = realpathOrSelf(start);
  return { repoRoot: self, worktree: self, remoteUrl: null };
}

/** The project's display name: rex's `config.json` "project", else the repository basename. */
export function projectName(repoRoot: string): string {
  const rexDir = statOf(join(repoRoot, ".ndx"))?.isDirectory() ? join(repoRoot, ".ndx", "rex") : join(repoRoot, ".rex");
  const raw = readText(join(rexDir, "config.json"));
  if (raw !== null) {
    try {
      const project = (JSON.parse(raw) as { project?: unknown } | null)?.project;
      if (typeof project === "string" && project.trim()) return project.trim();
    } catch {
      // malformed rex config — the basename below, as core does
    }
  }
  return basename(repoRoot);
}

export function slugifyProjectId(name: string): string {
  const slug = String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|(?<![-.])[-.]+$/g, "");
  return slug || "project";
}

/** `x` mounts extension sidecars at `/x/`; the hub refuses it as a project id. */
export function isReservedProjectId(id: string): boolean {
  return String(id).toLowerCase() === "x";
}

/**
 * The slug of the name, with a 6-hex hash of the origin URL (or the path) only
 * when the hub already holds that id for a different repository, or the slug
 * is reserved.
 */
export function deriveProjectId(
  name: string,
  { repoRoot, remoteUrl, registered }: { repoRoot: string; remoteUrl: string | null; registered: ReadonlyArray<{ id: string; repoRoot: string }> },
): string {
  const slug = slugifyProjectId(name);
  const existing = registered.find((p) => p.id === slug);
  if (!isReservedProjectId(slug) && (!existing || existing.repoRoot === repoRoot)) return slug;
  const hash = createHash("sha1").update(remoteUrl || repoRoot).digest("hex").slice(0, 6);
  return `${slug}-${hash}`;
}

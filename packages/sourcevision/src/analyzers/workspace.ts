/**
 * Workspace analyzer — detects and incorporates pre-analyzed sub-directories.
 *
 * When a subdirectory already has `.sourcevision/`, it's treated as a
 * pre-analyzed unit. Its zones are promoted into the parent analysis
 * with prefixed IDs instead of re-running Louvain on its files.
 */

import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import type {
  Manifest,
  Inventory,
  Imports,
  Zones,
  Zone,
  ZoneCrossing,
  SubAnalysisRef,
  Components,
  OutboundData,
  InfrastructureData,
} from "../schema/index.js";
import { DATA_FILES } from "../schema/data-files.js";
import { toPosix } from "../util/paths.js";
import { resolveSourcevisionPaths } from "../paths.js";
import { isExcludedDir } from "../util/project-walk.js";

// ── Types ────────────────────────────────────────────────────────────────────

/** A detected sub-analysis with its loaded data. */
export interface SubAnalysis {
  /** Unique ID derived from directory path (e.g., "packages-rex"). */
  id: string;
  /** Path prefix relative to root (e.g., "packages/rex"). */
  prefix: string;
  /** Path to the .sourcevision directory. */
  svDir: string;
  /** Loaded manifest. */
  manifest: Manifest;
  /** Loaded zones (if available). */
  zones?: Zones;
  /** Loaded inventory (if available). */
  inventory?: Inventory;
  /** Loaded imports (if available). */
  imports?: Imports;
  /** Loaded components (if available) — read for its `serverRoutes`. */
  components?: Components;
  /** Loaded outbound dependencies and declared contracts (if available). */
  outbound?: OutboundData;
  /** Loaded infrastructure discovery (if available). */
  infrastructure?: InfrastructureData;
  /**
   * The base URL this member serves on, from its `workspace.members` entry.
   * Absent on auto-detected members — auto-detection reads directories, and a
   * directory does not state an address.
   */
  baseUrl?: string;
}

/**
 * Read and parse one of a member's analysis files, or `undefined`.
 *
 * Absent and malformed are the same answer deliberately: a member analyzed
 * before a given file existed, and one whose file was truncated, both leave
 * the aggregator with nothing to read, and failing the whole aggregation over
 * one optional artifact would make a workspace unusable over a single stale
 * member.
 *
 * A file that resolves outside `rootReal` (the project root, symlinks
 * resolved) is not read either. The member and analysis directories are
 * checked before this, but a committed symlink can be a single file inside a
 * real `.sourcevision/`, and repository content must not widen what is read.
 */
export function readMemberFile<T>(svDir: string, fileName: string, rootReal: string): T | undefined {
  const path = join(svDir, fileName);
  if (!existsSync(path)) return undefined;
  if (!isWithin(realpathOrResolve(path), rootReal)) return undefined;
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as T;
  } catch {
    return undefined;
  }
}

/**
 * The optional analysis files every member load path reads, in one list so the
 * two loaders (auto-detection here, config resolution in
 * `workspace-aggregate.ts`) cannot drift into reading different sets.
 */
export function loadMemberArtifacts(svDir: string, rootReal: string): Pick<
  SubAnalysis,
  "zones" | "inventory" | "imports" | "components" | "outbound" | "infrastructure"
> {
  const read = <T>(fileName: string) => readMemberFile<T>(svDir, fileName, rootReal);
  const artifacts: ReturnType<typeof loadMemberArtifacts> = {};
  const zones = read<Zones>(DATA_FILES.zones);
  if (zones) artifacts.zones = zones;
  const inventory = read<Inventory>(DATA_FILES.inventory);
  if (inventory) artifacts.inventory = inventory;
  const imports = read<Imports>(DATA_FILES.imports);
  if (imports) artifacts.imports = imports;
  const components = read<Components>(DATA_FILES.components);
  if (components) artifacts.components = components;
  const outbound = read<OutboundData>(DATA_FILES.outbound);
  if (outbound) artifacts.outbound = outbound;
  const infrastructure = read<InfrastructureData>(DATA_FILES.infrastructure);
  if (infrastructure) artifacts.infrastructure = infrastructure;
  return artifacts;
}

// ── Detection ────────────────────────────────────────────────────────────────

/**
 * Directory names never descended into when looking for sub-analyses.
 *
 * `.claude` is present because agent sessions create git worktrees under
 * `.claude/worktrees/<name>/`. Each is a full checkout carrying its own
 * `.sourcevision/`, so without this the parent analysis absorbs a duplicate
 * copy of its own zones for every live worktree.
 */
const SKIP_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  ".claude",
  "dist",
  "build",
  "fixtures",
  "__fixtures__",
  "testdata",
  "__pycache__",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".cache",
  "coverage",
  ".output",
]);

/**
 * Resolve a path through symlinks. A path that does not exist yet is resolved
 * through its deepest existing ancestor, with the missing part appended, so it
 * compares against a resolved root on the same terms: on macOS the temp
 * directory `/var/folders/…` is really `/private/var/folders/…`, and a missing
 * member under a resolved root would otherwise look outside it. Keeps
 * comparisons total — a path with no resolvable ancestor is compared literally.
 */
export function realpathOrResolve(p: string): string {
  const abs = resolve(p);
  try {
    return realpathSync(abs);
  } catch {
    // Not there (yet): resolve the nearest ancestor that is.
  }
  const missing: string[] = [];
  let dir = abs;
  for (;;) {
    const parent = dirname(dir);
    if (parent === dir) return abs;
    missing.unshift(basename(dir));
    dir = parent;
    try {
      return join(realpathSync(dir), ...missing);
    } catch {
      // Keep walking up.
    }
  }
}

/** Is `p` itself a symbolic link (or junction)? A path that cannot be lstat'd is not. */
function isSymlink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Is the resolved path `p` the resolved root `rootReal` or inside it? */
export function isWithin(p: string, rootReal: string): boolean {
  const prefix = rootReal.endsWith(sep) ? rootReal : rootReal + sep;
  return p === rootReal || p.startsWith(prefix);
}

/**
 * Registered git worktrees nested strictly inside `rootDir`.
 *
 * These are separate checkouts of the same repository (agent session
 * worktrees under `.claude/`, the `.ndx-deploy-tmp` worktree created by
 * `packages/core/export.js`). Each carries a full copy of the tree including
 * `.sourcevision/`, so promoting one duplicates the entire parent analysis.
 *
 * The root itself is never included: running `sv analyze` from inside a
 * worktree must analyze that worktree normally.
 *
 * Best-effort. Git missing, not a repository, a failure, or a timeout all
 * yield an empty set and the scan proceeds exactly as it would have.
 */
function listNestedWorktrees(rootDir: string): ReadonlySet<string> {
  let stdout: unknown;
  try {
    stdout = execFileSync("git", ["worktree", "list", "--porcelain"], {
      windowsHide: true,
      cwd: rootDir,
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 5000,
    });
  } catch {
    return new Set();
  }

  if (typeof stdout !== "string") return new Set();

  const rootReal = realpathOrResolve(rootDir);
  const nested = new Set<string>();

  for (const line of stdout.split("\n")) {
    if (!line.startsWith("worktree ")) continue;
    const wt = line.slice("worktree ".length).trim();
    if (!wt) continue;

    const wtReal = realpathOrResolve(wt);
    if (wtReal !== rootReal && wtReal.startsWith(rootReal + sep)) {
      nested.add(wtReal);
    }
  }

  return nested;
}

/**
 * Recursively scan for .sourcevision directories within the project tree.
 * Skips the root .sourcevision itself and common excluded directories.
 */
function findSubSvDirs(
  rootDir: string,
  currentDir: string,
  results: string[],
  nestedWorktrees: ReadonlySet<string>,
): void {
  let entries: string[];
  try {
    entries = readdirSync(currentDir);
  } catch {
    return;
  }

  for (const entry of entries) {
    if (SKIP_DIRS.has(entry)) continue;

    const fullPath = join(currentDir, entry);
    // `sv analyze --exclude-dir`: never entered, not even to look for an
    // analysis directory, so one the run cannot read does not fail it.
    if (isExcludedDir(fullPath)) continue;
    // A symlinked directory is never walked, as the inventory walk never
    // walks one: its target may be another project (whose zones would be
    // promoted here, and which --deep would analyze and write into) or an
    // ancestor (two such links make the walk branch without end).
    if (isSymlink(fullPath)) continue;

    let stat;
    try {
      stat = statSync(fullPath);
    } catch {
      continue;
    }

    if (!stat.isDirectory()) continue;

    // A registered worktree is a duplicate checkout of this same repository —
    // never a sub-analysis. Only pay for the realpath when there are any.
    if (nestedWorktrees.size > 0 && nestedWorktrees.has(realpathOrResolve(fullPath))) {
      continue;
    }

    // This entry *is* currentDir's own analysis directory, so currentDir is a
    // sub-analysis. Compared as a resolved path rather than a directory name:
    // on the `.ndx` layout the analysis directory is nested inside the
    // container and is never a direct child entry.
    if (fullPath === resolveSourcevisionPaths(currentDir).svDir) {
      // Skip the root's own analysis directory
      const relPath = relative(rootDir, currentDir);
      if (relPath !== "") {
        results.push(currentDir);
      }
      continue;
    }

    // Check for .sourcevision inside this directory
    const svPath = resolveSourcevisionPaths(fullPath).svDir;
    if (existsSync(svPath) && !isSymlink(svPath) && statSync(svPath).isDirectory()) {
      results.push(fullPath);
      // Don't recurse into sub-analyzed directories (they manage their own children)
      continue;
    }

    // Recurse
    findSubSvDirs(rootDir, fullPath, results, nestedWorktrees);
  }
}

/**
 * Generate a unique ID from a relative path.
 * "packages/rex" → "packages-rex"
 */
function pathToId(relativePath: string): string {
  return relativePath
    .replace(/[\/\\]/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

/**
 * Load a sub-analysis from a directory that has a .sourcevision folder.
 */
function loadSubAnalysis(rootDir: string, subDir: string, rootReal: string): SubAnalysis | null {
  const svDir = resolveSourcevisionPaths(subDir).svDir;
  const manifest = readMemberFile<Manifest>(svDir, DATA_FILES.manifest, rootReal);
  if (!manifest) return null;

  const prefix = toPosix(relative(rootDir, subDir));
  const id = pathToId(prefix);

  return {
    id,
    prefix,
    svDir,
    manifest,
    ...loadMemberArtifacts(svDir, rootReal),
  };
}

/**
 * Detect all sub-analyses within the project tree.
 * Returns an array of SubAnalysis objects for directories that have
 * their own .sourcevision/ with a valid manifest.
 */
export function detectSubAnalyses(rootDir: string): SubAnalysis[] {
  const subDirs: string[] = [];
  // Resolved once per scan, not per directory.
  findSubSvDirs(rootDir, rootDir, subDirs, listNestedWorktrees(rootDir));

  // Belt and braces for links the walk cannot see (a symlinked `.ndx`
  // container, a link above the root): a candidate whose analysis resolves
  // outside the root is never loaded, so --deep never analyzes it either.
  const rootReal = realpathOrResolve(rootDir);
  const results: SubAnalysis[] = [];
  for (const subDir of subDirs) {
    const svReal = realpathOrResolve(resolveSourcevisionPaths(subDir).svDir);
    if (!isWithin(realpathOrResolve(subDir), rootReal) || !isWithin(svReal, rootReal)) continue;
    const sub = loadSubAnalysis(rootDir, subDir, rootReal);
    if (sub) {
      results.push(sub);
    }
  }

  return results.sort((a, b) => a.prefix.localeCompare(b.prefix));
}

// ── Zone Promotion ───────────────────────────────────────────────────────────

/**
 * Promote zones from a sub-analysis into the parent.
 * - Prefixes zone IDs to avoid collisions
 * - Adjusts file paths to be relative to root
 * - Sets childId and depth on promoted zones
 */
export function promoteZones(sub: SubAnalysis): Zone[] {
  if (!sub.zones?.zones) {
    return [];
  }

  return sub.zones.zones.map((zone) => ({
    ...zone,
    id: `${sub.id}:${zone.id}`,
    // File paths in sub-analysis are relative to sub-analysis root
    // Prefix them to make them relative to the parent root
    files: zone.files.map((f) => toPosix(join(sub.prefix, f))),
    entryPoints: zone.entryPoints.map((f) => toPosix(join(sub.prefix, f))),
    childId: sub.id,
    depth: 1,
  }));
}

/**
 * Promote crossings from a sub-analysis.
 * Prefixes zone IDs and adjusts file paths.
 */
export function promoteCrossings(sub: SubAnalysis): ZoneCrossing[] {
  if (!sub.zones?.crossings) {
    return [];
  }

  return sub.zones.crossings.map((c) => ({
    from: toPosix(join(sub.prefix, c.from)),
    to: toPosix(join(sub.prefix, c.to)),
    fromZone: `${sub.id}:${c.fromZone}`,
    toZone: `${sub.id}:${c.toZone}`,
  }));
}

/**
 * Get the path prefixes covered by sub-analyses.
 * Files under these prefixes should be excluded from the root's Louvain analysis.
 *
 * We use prefix matching (not explicit file lists) because sub-analyses may be
 * stale — new files added since the sub-analysis was run would otherwise leak
 * into the root analysis.
 */
export function getSubAnalyzedPrefixes(subAnalyses: SubAnalysis[]): string[] {
  return subAnalyses.map((sub) => sub.prefix + "/");
}

/**
 * Check if a file path is covered by any sub-analysis prefix.
 */
export function isSubAnalyzedFile(path: string, prefixes: string[]): boolean {
  return prefixes.some((prefix) => path.startsWith(prefix));
}

/**
 * Get the set of files that are covered by sub-analyses.
 * @deprecated Use getSubAnalyzedPrefixes + isSubAnalyzedFile for prefix-based matching.
 */
export function getSubAnalyzedFiles(subAnalyses: SubAnalysis[]): Set<string> {
  const files = new Set<string>();

  for (const sub of subAnalyses) {
    if (sub.inventory?.files) {
      for (const f of sub.inventory.files) {
        files.add(toPosix(join(sub.prefix, f.path)));
      }
    } else if (sub.zones?.zones) {
      // Fallback to zone files if inventory unavailable
      for (const zone of sub.zones.zones) {
        for (const f of zone.files) {
          files.add(toPosix(join(sub.prefix, f)));
        }
      }
    }
  }

  return files;
}

/**
 * Build SubAnalysisRef entries for the manifest.
 *
 * `manifestPath` is relative to `rootDir`, so the root is required rather than
 * reconstructed from `prefix`: a sub-analysis keeps its own folder layout, and
 * the directory holding its manifest is `sub.svDir` — not `prefix` joined to a
 * fixed directory name.
 */
export function buildSubAnalysisRefs(subAnalyses: SubAnalysis[], rootDir: string): SubAnalysisRef[] {
  return subAnalyses.map((sub) => ({
    id: sub.id,
    prefix: sub.prefix,
    manifestPath: toPosix(relative(rootDir, join(sub.svDir, DATA_FILES.manifest))),
  }));
}

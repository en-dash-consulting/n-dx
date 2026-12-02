/**
 * The project file walk: which directories are skipped, the `.gitignore` /
 * `.sourcevisionignore` filter, and the traversal itself.
 *
 * The inventory (`analyzers/inventory.ts`) and Terraform detection
 * (`language/detect.ts`) both walk through here, so a file one of them sees
 * is a file the other sees.
 *
 * @module sourcevision/util/project-walk
 */

import { existsSync, readdirSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { PROJECT_DIRS } from "@n-dx/llm-client";
import { isExceptedSubdirectory, markerMatches, skipsDirectory, type DirectorySkipRules } from "@n-dx/lang-kit";
import { toPosix } from "./paths.js";

// ── Skip patterns ────────────────────────────────────────────────────────────

/** Always-skipped directories regardless of language config. */
const BASE_SKIP_DIRS: ReadonlySet<string> = new Set([
  ".git",
  // n-dx tooling state, not user source — exclude from the inventory entirely
  // so generated PRD markdown / logs don't skew the Overview language stats.
  PROJECT_DIRS.SOURCEVISION,
  PROJECT_DIRS.REX,
  PROJECT_DIRS.HENCH,
]);

/**
 * Vendored third-party dependency directories, excluded from the inventory in
 * every project regardless of detected language. These hold code the project
 * did not author (like `node_modules`), so scanning them inflates language
 * stats and pollutes source-logic analysis. Per-language configs still add
 * their own vendored dirs (e.g. Go's `vendor/`, Python's virtualenvs); this
 * universal set covers cross-language conventions and the JS ecosystem's own
 * vendored dirs, which a non-Go/Python project would otherwise never skip.
 * Matched by exact directory name at any depth, so a plural `vendors/` dir or
 * a `vendor-utils.ts` source file is unaffected.
 *
 * `.terraform` holds Terraform's downloaded providers and modules. It is here
 * rather than only in the Terraform config so that a repository whose sole
 * `.tf` files are downloaded modules is neither detected as Terraform nor
 * inventoried with them.
 */
const VENDOR_SKIP_DIRS: ReadonlySet<string> = new Set([
  "vendor",
  "vendored",
  "third_party",
  "third-party",
  "thirdparty",
  "bower_components",
  "jspm_packages",
  "web_modules",
  "Godeps",
  ".yarn",
  ".terraform",
]);

/** The directories a walk skips, in the language config's terms. */
export type ProjectSkip = DirectorySkipRules;

/**
 * What the walk skips: the base and vendored sets, the language config's own
 * `skipDirectories`, `skipUnlessContains`, `skipBesideMarker`,
 * `skipOnlyBeside` and `skipOnlyBesideRootParents`, and the user's
 * `extraSkipDirs`. A vendored name the
 * language lists in `skipOnlyBeside` (PHP's `vendor`, beside `composer.json`)
 * follows that rule instead; the language's own `skipDirectories` (Go's
 * `vendor`) and the user's still skip it everywhere.
 */
export function projectSkip(
  language: ProjectSkip,
  extraSkipDirs: Iterable<string> = [],
): ProjectSkip {
  const vendored = [...VENDOR_SKIP_DIRS].filter((name) => !language.skipOnlyBeside?.has(name));
  return {
    skipDirectories: new Set([...BASE_SKIP_DIRS, ...vendored, ...language.skipDirectories, ...extraSkipDirs]),
    ...(language.skipUnlessContains ? { skipUnlessContains: language.skipUnlessContains } : {}),
    ...(language.skipBesideMarker ? { skipBesideMarker: language.skipBesideMarker } : {}),
    ...(language.skipOnlyBeside ? { skipOnlyBeside: language.skipOnlyBeside } : {}),
    ...(language.skipOnlyBesideRootParents ? { skipOnlyBesideRootParents: language.skipOnlyBesideRootParents } : {}),
  };
}

/**
 * Whether `dir` directly holds the marker `file`: that file, or for a
 * pattern marker (`*.ext`, `*Container.php`) any file it matches (lang-kit's
 * `markerMatches`); a marker ending in `/` asks for a directory. A
 * `*\/<marker>` marker looks one level down: a direct subdirectory that
 * `except` does not pass over (lang-kit's `isExceptedSubdirectory`) holds
 * `<marker>`.
 */
function directoryHolds(dir: string, file: string, except: readonly string[] = []): boolean {
  const lookAhead = file.startsWith("*/");
  const wantsDirectory = !lookAhead && file.endsWith("/");
  const marker = wantsDirectory ? file.slice(0, -1) : file;
  if (!lookAhead && !marker.includes("*")) return existsSync(join(dir, marker));
  try {
    const entries = readdirSync(dir, { withFileTypes: true });
    if (!lookAhead) return entries.some((e) => (wantsDirectory ? e.isDirectory() : e.isFile()) && markerMatches(e.name, marker));
    const inner = file.slice(2);
    return entries.some((e) => {
      if (!e.isDirectory()) return false;
      const sub = join(dir, e.name);
      return !isExceptedSubdirectory(e.name, except, (m) => directoryHolds(sub, m)) && directoryHolds(sub, inner);
    });
  } catch {
    return false; // Unreadable — holds nothing, so the directory stays skipped.
  }
}

// ── Ignore filter ────────────────────────────────────────────────────────────

interface IgnoreRule {
  regex: RegExp;
  negated: boolean;
  dirOnly: boolean;
}

function compilePattern(pattern: string): IgnoreRule {
  let negated = false;
  let dirOnly = false;

  // Leading ! means negation
  if (pattern.startsWith("!")) {
    negated = true;
    pattern = pattern.slice(1);
  }

  // Trailing / means directory-only
  if (pattern.endsWith("/")) {
    dirOnly = true;
    pattern = pattern.slice(0, -1);
  }

  // Leading / means anchored to root; otherwise matches at any depth
  const anchored = pattern.startsWith("/");
  if (anchored) {
    pattern = pattern.slice(1);
  }

  // Convert gitignore glob to regex
  let regex = "";
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        if (pattern[i + 2] === "/") {
          // **/ matches zero or more directories
          regex += "(?:.*/)?";
          i += 3;
          continue;
        }
        // ** at end or mid-pattern matches everything
        regex += ".*";
        i += 2;
        continue;
      }
      regex += "[^/]*";
      i++;
    } else if (ch === "?") {
      regex += "[^/]";
      i++;
    } else if (ch === "[") {
      // Pass through character classes
      const close = pattern.indexOf("]", i + 1);
      if (close === -1) {
        regex += "\\[";
        i++;
      } else {
        regex += pattern.slice(i, close + 1);
        i = close + 1;
      }
    } else if (".+^${}()|\\".includes(ch)) {
      regex += "\\" + ch;
      i++;
    } else {
      regex += ch;
      i++;
    }
  }

  // If pattern contains a slash, it's always anchored
  const hasSlash = pattern.includes("/");
  if (anchored || hasSlash) {
    regex = "^" + regex;
  } else {
    // Matches at any depth: can appear after a /
    regex = "(?:^|/)" + regex;
  }

  regex += "$";

  return { regex: new RegExp(regex), negated, dirOnly };
}

export class IgnoreFilter {
  private rules: IgnoreRule[] = [];
  private excludedDirs: string[] = [];

  add(content: string): void {
    for (const raw of content.split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      this.rules.push(compilePattern(line));
    }
  }

  /**
   * Ignore the root-relative directory `dir` (POSIX, no trailing `/`) and
   * everything under it. Matched literally, not as a glob, and no `!` rule
   * brings anything under it back: the walk never lists the directory.
   */
  excludeDir(dir: string): void {
    this.excludedDirs.push(dir);
  }

  ignores(path: string): boolean {
    const isDir = path.endsWith("/");
    const testPath = isDir ? path.slice(0, -1) : path;

    if (this.excludedDirs.some((d) => testPath === d || testPath.startsWith(`${d}/`))) return true;

    let ignored = false;
    for (const rule of this.rules) {
      if (rule.dirOnly && !isDir) continue;
      if (rule.regex.test(testPath)) {
        ignored = !rule.negated;
      }
    }
    return ignored;
  }
}

/**
 * Absolute directories the current `sv analyze` run excludes
 * (`--exclude-dir`), set for the length of the run by `setExcludedDirs`.
 * Process-wide so every walk that loads the ignore filter (inventory,
 * language detection, the SDLC profile) honours them without each phase
 * threading the flag through; absolute so a `--deep` sub-analysis, rooted
 * lower down, matches the same directories.
 */
let excludedDirs: readonly string[] = [];

/**
 * Set the absolute directories every ignore filter loaded from now on
 * excludes, and return the previous set so a caller can restore it.
 */
export function setExcludedDirs(dirs: readonly string[]): readonly string[] {
  const previous = excludedDirs;
  excludedDirs = [...dirs];
  return previous;
}

/**
 * Whether the absolute directory `dir` is one the current run excludes, for
 * a walk that does not go through the ignore filter (the sub-analysis scan).
 * Exact match: such a walk stops at the directory, so never sees below it.
 */
export function isExcludedDir(dir: string): boolean {
  return excludedDirs.includes(dir);
}

export async function loadIgnoreFilter(rootDir: string): Promise<IgnoreFilter> {
  const filter = new IgnoreFilter();

  for (const name of [".gitignore", ".sourcevisionignore"]) {
    try {
      const content = await readFile(join(rootDir, name), "utf-8");
      filter.add(content);
    } catch {
      // File doesn't exist — skip
    }
  }

  for (const abs of excludedDirs) {
    const rel = toPosix(relative(rootDir, abs));
    // Outside this root (a sibling of a --deep sub-package), or the root itself.
    if (rel === "" || rel === ".." || rel.startsWith("../") || isAbsolute(rel)) continue;
    filter.excludeDir(rel);
  }

  return filter;
}

// ── Traversal ────────────────────────────────────────────────────────────────

/**
 * Yield every file under `dir` as a POSIX path relative to `rootDir`, depth
 * first in `readdir` order. Skips the directories `skip` names (see
 * `skipsDirectory`), paths the ignore filter rejects, and `.gitkeep`. A file
 * named like a skipped directory is skipped too. Symlinks are not followed. A
 * consumer that stops early (`break` / `return`) stops the walk.
 */
export async function* walkProjectFiles(
  dir: string,
  rootDir: string,
  ig: IgnoreFilter,
  skip: ProjectSkip,
): AsyncGenerator<string> {
  const entries = await readdir(dir, { withFileTypes: true });
  const parentHolds = (file: string): boolean => directoryHolds(dir, file);
  const rootHolds = (file: string): boolean => directoryHolds(rootDir, file);

  for (const entry of entries) {
    if (entry.name === ".gitkeep") continue;

    const fullPath = join(dir, entry.name);
    const relPath = toPosix(relative(rootDir, fullPath));

    if (entry.isDirectory()) {
      const holds = (file: string, except: readonly string[]): boolean => directoryHolds(fullPath, file, except);
      if (skipsDirectory(skip, entry.name, holds, { path: relPath, parentHolds, rootHolds })) continue;
      if (ig.ignores(relPath + "/")) continue;
      yield* walkProjectFiles(fullPath, rootDir, ig, skip);
    } else if (entry.isFile()) {
      if (
        skip.skipDirectories.has(entry.name) ||
        skip.skipUnlessContains?.has(entry.name) ||
        skip.skipBesideMarker?.has(entry.name) ||
        skip.skipOnlyBeside?.has(entry.name)
      ) continue;
      if (ig.ignores(relPath)) continue;
      yield relPath;
    }
  }
}

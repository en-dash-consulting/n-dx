/**
 * The workspace package manifests suite selection works from
 * (scripts/lib/select-suites.mjs keeps no fs access, so it reads them here).
 * Used by scripts/run-all-tests.mjs and scripts/bench/validation-bench.mjs.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { vitestConfigTooling } from "./select-suites.mjs";

const VITEST_CONFIG_NAMES = ["vitest.config.ts", "vitest.config.mts", "vitest.config.js", "vitest.config.mjs"];

/** A quoted relative path (`"./x.js"`, `'../y.mjs'`): an import, or a `new URL(…, import.meta.url)`. */
const RELATIVE_SPECIFIER = /["'`](\.\.?\/[^"'`\s]+)["'`]/g;

/**
 * The root `tests/` modules the package's vitest config loads, and every
 * `tests/` file those modules name by relative path in turn — the
 * hidden-child-process alias's wrapper is loaded that way, never by the config
 * itself. None without a config.
 */
function testToolingOf(root, pkgDir) {
  const config = VITEST_CONFIG_NAMES.map((name) => join(pkgDir, name)).find((path) => existsSync(path));
  if (!config) return [];
  const found = vitestConfigTooling(readFileSync(config, "utf-8"));
  for (let i = 0; i < found.length; i++) {
    let text;
    try {
      text = readFileSync(join(root, found[i]), "utf-8");
    } catch {
      continue;
    }
    for (const [, specifier] of text.matchAll(RELATIVE_SPECIFIER)) {
      const rel = posix.normalize(posix.join(posix.dirname(found[i]), specifier));
      if (!rel.startsWith("tests/") || found.includes(rel)) continue;
      if (statSync(join(root, rel), { throwIfNoEntry: false })?.isFile()) found.push(rel);
    }
  }
  return found;
}

/**
 * Every workspace package manifest under `<root>/packages`, in a stable order,
 * with its directory name and the shared test tooling its vitest config loads.
 * A directory without a readable named manifest is skipped.
 *
 * @param {string} root the repository root
 * @returns {import("./select-suites.mjs").Manifest[]}
 */
export function readWorkspaceManifests(root) {
  const packagesDir = join(root, "packages");
  if (!existsSync(packagesDir)) return [];

  const manifests = [];
  for (const entry of readdirSync(packagesDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const manifestPath = join(packagesDir, entry.name, "package.json");
    if (!existsSync(manifestPath)) continue;

    let manifest;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    } catch {
      continue;
    }
    if (!manifest?.name) continue;
    manifests.push({
      dir: entry.name,
      name: manifest.name,
      hasTest: Boolean(manifest.scripts?.test),
      hasTestCoverage: Boolean(manifest.scripts?.["test:coverage"]),
      dependencies: manifest.dependencies,
      devDependencies: manifest.devDependencies,
      testTooling: testToolingOf(root, join(packagesDir, entry.name)),
    });
  }
  return manifests;
}

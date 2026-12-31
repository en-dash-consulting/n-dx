/**
 * Zone classification for the zone gates in tests/e2e/architecture-policy.test.js.
 *
 * Louvain names zones afresh on every analysis (tests-2, tests-e2e, …), so a
 * zone is judged by its files, not its id: a zone whose files are all tests or
 * test support is a test zone. A zone holding any production file is never
 * classified by that rule. An explicit `sourcevision.zones.types` entry in
 * `.n-dx.json` always wins.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** A path segment that holds tests or their support files. */
const TEST_DIR = /(^|\/)(tests?|__tests__|__mocks__)\//;
/** A test file outside a test directory. */
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

/** True when `path` is a test or test-support file (fixtures, helpers, harness). */
export function isTestSupportFile(path) {
  return TEST_DIR.test(path) || TEST_FILE.test(path);
}

/** `sourcevision.zones.types` from `<root>/.n-dx.json`, or `{}`. */
export function loadZoneTypeOverrides(root) {
  const configPath = join(root, ".n-dx.json");
  if (!existsSync(configPath)) return {};
  return JSON.parse(readFileSync(configPath, "utf-8"))?.sourcevision?.zones?.types ?? {};
}

/**
 * The type of `zone` ({ id, files }): its explicit override, else `"test"` when
 * every file is a test or test-support file, else `undefined` (production).
 */
export function zoneType(zone, overrides) {
  const explicit = overrides[zone.id];
  if (explicit) return explicit;
  const files = zone.files ?? [];
  if (files.length > 0 && files.every(isTestSupportFile)) return "test";
  return undefined;
}

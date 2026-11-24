/**
 * `ndx config --help` lists every dashboard feature toggle, with its default.
 *
 * The toggles' registry is FEATURE_REGISTRY in the web package
 * (packages/web/src/server/routes-features.ts). config.js is orchestration
 * tier and cannot import it, so the help's `features.*` block is written by
 * hand, and this test is what keeps the two from drifting: it once listed
 * nine keys, eight of which did nothing, and none of the live toggles.
 */

import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = join(import.meta.dirname, "../..");

const { featureRegistryDefaults } = await import(
  pathToFileURL(join(ROOT, "packages/web/dist/server/routes-features.js")).href
);
const { HELP_TEXT } = await import(pathToFileURL(join(ROOT, "packages/core/config.js")).href);

/**
 * Help entries by key: a line `  <key>  <type>  <text>` plus the deeper
 * indented lines that continue it, as one string.
 */
function helpEntries() {
  const entries = new Map();
  let current = null;
  for (const line of HELP_TEXT.split("\n")) {
    const start = /^ {2}([a-zA-Z][\w.]*)\s{2,}\S/.exec(line);
    if (start) {
      current = start[1];
      entries.set(current, line);
    } else if (current && /^ {20,}\S/.test(line)) {
      entries.set(current, `${entries.get(current)} ${line.trim()}`);
    } else {
      current = null;
    }
  }
  return entries;
}

describe("ndx config --help: feature toggles", () => {
  const entries = helpEntries();

  it("lists every registry toggle as features.<key>, with its default", () => {
    const registry = featureRegistryDefaults();
    expect(registry.length).toBeGreaterThan(0);
    for (const { key, defaultValue } of registry) {
      const entry = entries.get(`features.${key}`);
      expect(entry, `features.${key} is missing from ndx config --help`).toBeDefined();
      expect(entry, `features.${key}`).toContain("boolean");
      expect(entry, `features.${key}`).toContain(`(default: ${defaultValue})`);
    }
  });

  it("lists no features.* key the registry does not have", () => {
    const registry = new Set(featureRegistryDefaults().map((d) => `features.${d.key}`));
    const documented = [...entries.keys()].filter((k) => k.startsWith("features."));
    expect(documented.filter((k) => !registry.has(k))).toEqual([]);
  });

  it("lists web.sidecarGithubReads, the gh permission branch health and the Sidecar use, off by default", () => {
    expect(entries.get("web.sidecarGithubReads")).toContain("(default: false)");
  });
});

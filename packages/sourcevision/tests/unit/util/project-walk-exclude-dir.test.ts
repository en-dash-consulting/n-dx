/**
 * `--exclude-dir` in the ignore filter: an excluded directory and everything
 * under it are ignored, literally and beyond the reach of a `!` rule, and the
 * process-wide set reaches every filter loaded while it is in force.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { IgnoreFilter, loadIgnoreFilter, setExcludedDirs } from "../../../src/util/project-walk.js";

describe("IgnoreFilter.excludeDir", () => {
  it("ignores the directory and everything under it, and nothing beside it", () => {
    const ig = new IgnoreFilter();
    ig.excludeDir("db/data");
    expect(ig.ignores("db/data/")).toBe(true);
    expect(ig.ignores("db/data/x/")).toBe(true);
    expect(ig.ignores("db/data/x/a.ts")).toBe(true);
    expect(ig.ignores("db/")).toBe(false);
    expect(ig.ignores("db/data-old/")).toBe(false);
    expect(ig.ignores("src/db/data/")).toBe(false);
  });

  it("matches the name literally, not as a glob", () => {
    const ig = new IgnoreFilter();
    ig.excludeDir("a[1]");
    expect(ig.ignores("a[1]/")).toBe(true);
    expect(ig.ignores("a1/")).toBe(false);
  });

  it("is not undone by a negated ignore rule", () => {
    const ig = new IgnoreFilter();
    ig.add("!scripts/\n!scripts/**");
    ig.excludeDir("scripts");
    expect(ig.ignores("scripts/")).toBe(true);
    expect(ig.ignores("scripts/run.ts")).toBe(true);
  });
});

describe("loadIgnoreFilter with excluded directories", () => {
  let root: string | undefined;
  afterEach(() => {
    setExcludedDirs([]);
    if (root) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  it("excludes each directory under the root, relative to it, beside the ignore files", async () => {
    root = mkdtempSync(join(tmpdir(), "sv-exclude-dir-"));
    writeFileSync(join(root, ".gitignore"), "*.log\n");
    setExcludedDirs([join(root, "scripts"), join(root, "pkg", "db")]);
    const ig = await loadIgnoreFilter(root);
    expect(ig.ignores("scripts/")).toBe(true);
    expect(ig.ignores("pkg/db/x.ts")).toBe(true);
    expect(ig.ignores("debug.log")).toBe(true);
    expect(ig.ignores("src/a.ts")).toBe(false);

    // A sub-analysis rooted at pkg/ sees db/ relative to itself, and nothing
    // outside it.
    const sub = await loadIgnoreFilter(join(root, "pkg"));
    expect(sub.ignores("db/")).toBe(true);
    expect(sub.ignores("scripts/")).toBe(false);
  });

  it("returns the previous set, so a caller can restore it", () => {
    const outer = [join(tmpdir(), "a")];
    expect(setExcludedDirs(outer)).toEqual([]);
    expect(setExcludedDirs([])).toEqual(outer);
  });
});

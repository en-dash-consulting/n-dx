/**
 * The root-shard labels (`root-shard-1`, `root-shard-2`) split `root` with
 * vitest's `--shard`, and CI runs one half per job. A file in neither half
 * would never run in CI; a file in both would run twice. This asks vitest
 * itself which files each shard selects (`vitest list --filesOnly`), never a
 * copy of its hash, so it holds as files are added.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { join, relative, sep } from "node:path";
import { ROOT_SHARDS } from "../../scripts/lib/select-suites.mjs";

const ROOT = join(import.meta.dirname, "../..");
const VITEST_BIN = join(ROOT, "node_modules/vitest/vitest.mjs");

/** Root test files vitest selects with `args`, repo-relative. */
function listed(...args) {
  const result = spawnSync(process.execPath, [VITEST_BIN, "list", "--filesOnly", "--json", ...args], {
    cwd: ROOT,
    encoding: "utf8",
    windowsHide: true,
  });
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout).map(({ file }) => relative(ROOT, file).split(sep).join("/"));
}

describe("root shards", () => {
  const shards = Object.values(ROOT_SHARDS);

  it("are 1/N to N/N, one label each", () => {
    expect(shards).toEqual(shards.map((_, i) => `${i + 1}/${shards.length}`));
  });

  it("run every root test file in exactly one shard", () => {
    const all = listed();
    expect(all.length).toBeGreaterThan(100);
    const halves = shards.map((shard) => listed(`--shard=${shard}`));
    for (const half of halves) expect(half.length).toBeGreaterThan(0);
    const seen = halves.flat();
    const twice = seen.filter((file, i) => seen.indexOf(file) !== i);
    expect(twice, "files in more than one shard").toEqual([]);
    expect(seen.sort()).toEqual([...all].sort());
  });
});

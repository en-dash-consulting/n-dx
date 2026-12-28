/**
 * The root-shard labels (`root-shard-1`, `root-shard-2`) split `root` with
 * vitest's `--shard`, and CI runs one half per job. A file in neither half
 * would never run in CI; a file in both would run twice. This asks vitest
 * itself which files each shard selects (`vitest list --filesOnly`), never a
 * copy of its hash, so it holds as files are added.
 *
 * Vitest sorts the files by a hash of each path and cuts the list into equal
 * parts, so leaving one file out moves the cut. The halves are therefore
 * listed with the exclusion every root run has (EVALS_EXCLUDE), as the runner
 * passes it.
 */
import { beforeAll, describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { join, relative, sep } from "node:path";
import { EVALS_EXCLUDE } from "../../scripts/lib/evals-exclude.mjs";
import { ROOT_SHARDS } from "../../scripts/lib/select-suites.mjs";

const ROOT = join(import.meta.dirname, "../..");
const VITEST_BIN = join(ROOT, "node_modules/vitest/vitest.mjs");

/**
 * The only root test file that runs in neither half: the sourcevision eval
 * gate makes paid LLM calls and runs only through `pnpm gauntlet:evals`.
 */
const NEVER_IN_A_SHARD = ["tests/gauntlet/sourcevision-evals/evals.test.js"];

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

  describe("as the runner lists them", () => {
    const excluded = ["--exclude", EVALS_EXCLUDE];
    let halves;
    let seen;

    beforeAll(() => {
      halves = shards.map((shard) => listed(`--shard=${shard}`, ...excluded));
      seen = halves.flat();
    });

    it("run every root test file in exactly one shard", () => {
      const all = listed(...excluded);
      expect(all.length).toBeGreaterThan(100);
      for (const half of halves) expect(half.length).toBeGreaterThan(0);
      const twice = seen.filter((file, i) => seen.indexOf(file) !== i);
      expect(twice, "files in more than one shard").toEqual([]);
      expect([...seen].sort()).toEqual([...all].sort());
    });

    it("leave out only the paid sourcevision evals from the full listing", () => {
      const inAShard = new Set(seen);
      const missing = listed().filter((file) => !inAShard.has(file)).sort();
      expect(missing, "root test files in neither shard").toEqual(NEVER_IN_A_SHARD);
    });
  });
});

/**
 * Which `ci.restrictedImports` `excludeDirs` entries `ndx ci`'s sourcevision
 * step passes on as `--exclude-dir`: only those that exist and cannot be
 * listed. A readable excluded directory is still analysed, so analysis output
 * does not change for a project that merely scopes the import rule.
 *
 * The end-to-end case (an unreadable scripts/ outside git, ndx ci exiting 0)
 * is "unreadable directory excluded outside git" in tests/e2e/cli-ci.test.js.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { unlistableExcludedDirs } from "../../packages/core/ci.js";

let dir;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ci-unlistable-exclude-"));
});
afterEach(async () => {
  await chmod(join(dir, "scripts"), 0o755).catch(() => {});
  await rm(dir, { recursive: true, force: true });
});

async function configure(excludeDirs) {
  await writeFile(
    join(dir, ".n-dx.json"),
    JSON.stringify({ ci: { restrictedImports: [{ module: "node:child_process", allow: [], excludeDirs }] } }) + "\n",
  );
}

describe("unlistableExcludedDirs", () => {
  it("passes on no readable excluded directory, so it is still analysed", async () => {
    await mkdir(join(dir, "scripts"));
    await configure(["scripts/"]);
    expect(await unlistableExcludedDirs(dir)).toEqual([]);
  });

  it("passes on no excluded directory that does not exist", async () => {
    await configure(["db-data"]);
    expect(await unlistableExcludedDirs(dir)).toEqual([]);
  });

  it("passes on nothing without a config, or with a rule it cannot parse", async () => {
    expect(await unlistableExcludedDirs(dir)).toEqual([]);
    await configure(["../outside"]);
    expect(await unlistableExcludedDirs(dir)).toEqual([]);
  });

  // POSIX only: chmod 000 does not stop the owner on Windows, and root reads anything.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "passes on an excluded directory it cannot list, once, root-relative and without the trailing slash",
    async () => {
      await mkdir(join(dir, "scripts"));
      await writeFile(
        join(dir, ".n-dx.json"),
        JSON.stringify({
          ci: {
            restrictedImports: [
              { module: "node:child_process", allow: [], excludeDirs: ["scripts/"] },
              { module: "node:fs", allow: [], excludeDirs: ["./scripts"] },
            ],
          },
        }) + "\n",
      );
      await chmod(join(dir, "scripts"), 0o000);
      expect(await unlistableExcludedDirs(dir)).toEqual(["scripts"]);
    },
  );
});

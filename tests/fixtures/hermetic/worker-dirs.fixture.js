/**
 * A test that runs in a real vitest worker under the harness, for
 * tests/integration/hermetic-worker-dirs.test.js: writes the worker's temp
 * directories, and whether each exists, to the file NDX_TEST_DIRS_REPORT
 * names. The parent checks they are gone once the run has ended.
 */
import { existsSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { expect, it } from "vitest";
import { RUN_ID_ENV, hermeticEnv } from "../../hermetic-harness.mjs";

it("creates the worker's temp directories", () => {
  const harnessRoot = dirname(dirname(hermeticEnv().GIT_CONFIG_GLOBAL));
  const dirs = [harnessRoot, process.env.CODEX_HOME, process.env.N_DX_HOME];
  for (const dir of dirs) expect(existsSync(dir)).toBe(true);
  writeFileSync(process.env.NDX_TEST_DIRS_REPORT, JSON.stringify({ runId: process.env[RUN_ID_ENV], dirs }));
});

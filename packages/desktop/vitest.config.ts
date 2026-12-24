import { configDefaults, defineConfig } from "vitest/config";
import { hiddenChildProcessAlias } from "../../tests/hidden-child-process-alias.mjs";
import { testMaxWorkers } from "../../tests/test-max-workers.mjs";
import { coverageConfig } from "../../tests/vitest-coverage.mjs";

// Coverage floors for `test:coverage`: what this suite reached, rounded down, less one point.
// Raise them as coverage rises. See tests/vitest-coverage.mjs.
const COVERAGE_FLOORS = { statements: 55, branches: 63, functions: 56, lines: 55 };

export default defineConfig({
  resolve: {
    alias: [
      ...hiddenChildProcessAlias,
      // Map local .js imports to .ts files, as the sibling packages do.
      { find: /^(\..+)\.js$/, replacement: "$1.ts" },
    ],
  },
  test: {
    coverage: coverageConfig({ thresholds: COVERAGE_FLOORS }),
    // NDX_TEST_MAX_WORKERS caps workers for every project; unset keeps vitest's default.
    maxWorkers: testMaxWorkers(),
    // Run id for the per-worker temp dirs, and their removal at the end. See tests/setup-hermetic-run.js.
    globalSetup: ["../../tests/setup-hermetic-run.js"],
    setupFiles: [
      "../../tests/setup-color-env.js",
      "../../tests/setup-hermetic-env.js",
      "../../tests/setup-exit-trace.js",
    ],
    include: ["tests/**/*.test.ts"],
    // The listening suites `scripts/run-vitest-bind-aware.mjs desktop` drops
    // where loopback bind is refused, as a newline-separated list.
    exclude: [
      ...configDefaults.exclude,
      ...(process.env["NDX_TEST_EXTRA_EXCLUDE"] ?? "").split("\n").map((p) => p.trim()).filter(Boolean),
    ],
    silent: "passed-only",
  },
});

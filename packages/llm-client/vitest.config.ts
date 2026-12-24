import { defineConfig } from "vitest/config";
import { isolationProjects } from "../../tests/vitest-isolation.mjs";
import { hiddenChildProcessAlias } from "../../tests/hidden-child-process-alias.mjs";
import { testMaxWorkers } from "../../tests/test-max-workers.mjs";
import { coverageConfig } from "../../tests/vitest-coverage.mjs";

// Coverage floors for `test:coverage`: what this suite reached, rounded down, less one point.
// Raise them as coverage rises. See tests/vitest-coverage.mjs.
const COVERAGE_FLOORS = { statements: 86, branches: 80, functions: 89, lines: 88 };

export default defineConfig({
  resolve: {
    alias: [
      ...hiddenChildProcessAlias,
      // Map local .js imports to .ts files
      { find: /^(\..+)\.js$/, replacement: "$1.ts" },
    ],
  },
  test: {
    coverage: coverageConfig({ thresholds: COVERAGE_FLOORS }),
    // NDX_TEST_MAX_WORKERS caps workers for every project; unset keeps vitest's default.
    maxWorkers: testMaxWorkers(),
    // Console output is kept for failing tests and dropped for passing ones.
    // A green run of the monorepo printed 7500 lines from hench and 5300 from
    // rex (run 38193308009), every one of them from a test that passed; the
    // lines a failure needs are exactly the ones this still prints.
    silent: "passed-only",
    // Shared: pin color detection so an ambient FORCE_COLOR in the developer's
    // shell cannot change test verdicts. See tests/setup-color-env.js.
    // Run id for the per-worker temp dirs, and their removal at the end. See tests/setup-hermetic-run.js.
    globalSetup: ["../../tests/setup-hermetic-run.js"],
    setupFiles: [
      "../../tests/setup-color-env.js",
      // The harness gives a temp ndx home, so no test reads the developer's
      // credential store.
      "../../tests/setup-hermetic-env.js", "../../tests/setup-exit-trace.js",
      // Clears TYPESAFE_API_KEY. askJev reads it from process.env by default,
      // so without this an ambient key turns any test that forgets to pass
      // `env` into a live, billed request. Moved here with the Jev client.
      "../../tests/setup-judgment-env.js",
    ],
    include: ["tests/**/*.test.ts"],
    // Two projects over the same files: the ones that mock modules or globals
    // get a worker each, everything else shares workers. See
    // tests/vitest-isolation.mjs for the split and the numbers behind it.
    projects: isolationProjects({ root: import.meta.dirname, name: "llm-client" }),
  },
});

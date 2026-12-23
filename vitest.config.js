import { defineConfig } from "vitest/config";
import { hiddenChildProcessAlias } from "./tests/hidden-child-process-alias.mjs";
import { testMaxWorkers } from "./tests/test-max-workers.mjs";

// Coverage floors for packages/core under root `--coverage` runs: what the root
// suites reached, rounded down, less one point. Raise them as coverage rises.
// See tests/vitest-coverage.mjs for the policy.
const CORE_COVERAGE_FLOORS = { statements: 72, branches: 60, functions: 75, lines: 73 };

export default defineConfig({
  resolve: { alias: [...hiddenChildProcessAlias] },
  test: {
    // Off unless `--coverage` is passed (`pnpm test:coverage`, or
    // `run-all-tests.mjs --coverage`); a plain run never loads the provider.
    // The root suites drive packages/core and scripts mostly through spawned
    // CLIs, so `autoAttachSubprocess` gives each child process NODE_V8_COVERAGE
    // and merges what they write. Report: coverage/ at the repository root.
    coverage: {
      // The stock v8 provider, through a module the root can resolve; see its header.
      provider: "custom",
      customProviderModule: "./tests/v8-coverage-provider.mjs",
      autoAttachSubprocess: true,
      include: ["packages/core/**/*.{js,mjs}", "scripts/**/*.{js,mjs}"],
      exclude: ["**/node_modules/**"],
      reporter: ["text-summary", "html", "lcov", "json", "json-summary"],
      reportsDirectory: "coverage",
      // A failing suite still writes its report, so the lines it missed can be read.
      reportOnFailure: true,
      // Only packages/core has a floor; scripts/ is measured, not held to one.
      thresholds: { "packages/core/**": CORE_COVERAGE_FLOORS },
    },
    // NDX_TEST_MAX_WORKERS caps workers for every project; unset keeps vitest's default.
    maxWorkers: testMaxWorkers(),
    // Console output is kept for failing tests and dropped for passing ones.
    // A green run of the monorepo printed 7500 lines from hench and 5300 from
    // rex (run 38193308009), every one of them from a test that passed; the
    // lines a failure needs are exactly the ones this still prints.
    silent: "passed-only",
    include: ["tests/**/*.test.js"],
    // verify-build: dist/ is current. setup-hermetic-run: the run id for the
    // per-worker temp dirs, and their removal at the end (see its header).
    globalSetup: ["tests/e2e/verify-build.js", "tests/setup-hermetic-run.js"],
    // Runs inside each worker before it loads any test module — early enough to
    // beat the memoised color cache in cli-brand.js. See the file header.
    setupFiles: ["tests/setup-color-env.js", "tests/setup-hermetic-env.js", "tests/setup-exit-trace.js", "tests/setup-judgment-env.js"],
    // Must stay above the spawn guardrail in tests/e2e/e2e-helpers.js
    // (DEFAULT_TIMEOUT) so a hung CLI is reported as a precise spawn timeout
    // rather than an opaque "test timed out", and above the total budget of
    // suites that spawn several CLIs in one test.
    testTimeout: 120000,
    // Never below testTimeout. Vitest's default is 10s, so a beforeEach that
    // builds the fixture a test needs was being given a twelfth of the test's
    // own budget — an oversight rather than a policy. Hooks here do the same
    // spawning work the tests do (mkdtemp, git init/add/commit), which on a
    // loaded Windows runner legitimately outruns 10s.
    hookTimeout: 120000,
  },
});

import { defineConfig } from "vitest/config";
import { hiddenChildProcessAlias } from "../../tests/hidden-child-process-alias.mjs";
import { testMaxWorkers } from "../../tests/test-max-workers.mjs";
import { coverageConfig } from "../../tests/vitest-coverage.mjs";

// Coverage floors for `test:coverage`: what this suite reached, rounded down, less one point.
// Raise them as coverage rises. See tests/vitest-coverage.mjs.
const COVERAGE_FLOORS = { statements: 62, branches: 52, functions: 69, lines: 67 };

// The tests need none of vite.config.ts, which stays importable without vitest.
export default defineConfig({
  resolve: { alias: [...hiddenChildProcessAlias] },
  test: {
    coverage: coverageConfig({ thresholds: COVERAGE_FLOORS }),
    maxWorkers: testMaxWorkers(),
    environment: "node",
    // The pages count the person's own days. tests/days.test.tsx sets other time zones than this one.
    env: { TZ: "UTC" },
    include: ["tests/**/*.test.{ts,tsx}"],
    // The hermetic harness, as every package suite (TESTING.md#hermetic-harness).
    // Run id for the per-worker temp dirs, and their removal at the end. See tests/setup-hermetic-run.js.
    globalSetup: ["../../tests/setup-hermetic-run.js"],
    setupFiles: ["../../tests/setup-hermetic-env.js"],
  },
});

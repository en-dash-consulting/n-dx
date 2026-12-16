import { defineConfig } from "vitest/config";
import { hiddenChildProcessAlias } from "../../tests/hidden-child-process-alias.mjs";
import { testMaxWorkers } from "../../tests/test-max-workers.mjs";

export default defineConfig({
  resolve: {
    alias: [
      ...hiddenChildProcessAlias,
      // Map local .js imports to .ts files, as the sibling packages do.
      { find: /^(\..+)\.js$/, replacement: "$1.ts" },
    ],
  },
  test: {
    // NDX_TEST_MAX_WORKERS caps workers for every project; unset keeps vitest's default.
    maxWorkers: testMaxWorkers(),
    setupFiles: [
      "../../tests/setup-color-env.js",
      "../../tests/setup-hermetic-env.js",
      "../../tests/setup-exit-trace.js",
    ],
    include: ["tests/**/*.test.ts"],
    silent: "passed-only",
  },
});

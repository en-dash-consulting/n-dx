import { defineConfig } from "vitest/config";
import { resolve } from "node:path";
import { hiddenChildProcessAlias } from "../../tests/hidden-child-process-alias.mjs";
import { testMaxWorkers } from "../../tests/test-max-workers.mjs";
import { coverageConfig } from "../../tests/vitest-coverage.mjs";

const rexRoot = resolve(import.meta.dirname, "../rex");
const svRoot = resolve(import.meta.dirname, "../sourcevision");
const henchRoot = resolve(import.meta.dirname, "../hench");
const llmClientRoot = resolve(import.meta.dirname, "../llm-client");
const packagesRoot = resolve(import.meta.dirname, "..");

// Coverage floors for `test:coverage`: what this suite reached, rounded down, less one point.
// Raise them as coverage rises. See tests/vitest-coverage.mjs.
const COVERAGE_FLOORS = { statements: 89, branches: 79, functions: 93, lines: 91 };

export default defineConfig({
  resolve: {
    alias: [
      ...hiddenChildProcessAlias,
      // Map bare package imports to their source public.ts barrels for vitest,
      // as hench and web do, so tests run against src rather than a stale dist.
      { find: /^@n-dx\/rex$/, replacement: `${rexRoot}/src/public.ts` },
      { find: /^@n-dx\/rex\/dist\/(.+)\.js$/, replacement: `${rexRoot}/src/$1.ts` },
      { find: /^@n-dx\/sourcevision$/, replacement: `${svRoot}/src/public.ts` },
      { find: /^@n-dx\/sourcevision\/dist\/(.+)\.js$/, replacement: `${svRoot}/src/$1.ts` },
      { find: /^@n-dx\/hench$/, replacement: `${henchRoot}/src/public.ts` },
      { find: /^@n-dx\/llm-client$/, replacement: `${llmClientRoot}/src/public.ts` },
      // sourcevision imports @n-dx/lang-kit and loads the @n-dx/lang-* packs; their
      // dist would hit the .js → .ts rewrite, so map each to its source barrel
      { find: /^@n-dx\/(lang-[a-z]+)$/, replacement: `${packagesRoot}/$1/src/index.ts` },
      // Map local .js imports to .ts files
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
      // Credential isolation: a temp ndx home (the harness) and no ambient
      // TYPESAFE_API_KEY. Required by tests/e2e/credential-isolation-setup-policy.test.js.
      "../../tests/setup-hermetic-env.js", "../../tests/setup-exit-trace.js",
      "../../tests/setup-judgment-env.js",
    ],
    include: ["tests/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});

/**
 * Coverage provider that also records which lines each test file covered.
 *
 * It is vitest's own v8 provider with one change: before the normal merged
 * report, `generateCoverage` converts each test file's raw V8 coverage on its
 * own and writes `per-test.json` into the reports directory:
 *
 *   { "<test file>": { "<source file>": [covered line, ...] } }
 *
 * Paths are relative to the vitest root, with forward slashes. A line counts
 * as covered by the rule `scripts/coverage-lines.mjs` uses (a statement
 * starting on it ran), so the two scripts agree on what a line is.
 *
 * It is opt-in and never configured in a vitest config:
 * `scripts/coverage-overlap.mjs --record` passes it on the command line as
 * `--coverage.provider=custom --coverage.customProviderModule=<this file>`.
 *
 * Two constraints, both found the hard way during the December 2026 test review:
 *
 * 1. The default export is the stock runtime module object itself, with only
 *    `getProvider` replaced. Its methods keep the inspector session on `this`;
 *    a copy (`{ ...stock, getProvider }`) splits that state, and a shared,
 *    non-isolated worker (`isolate: false`, as in every package's shared
 *    project) then fails with "V8 provider missing inspector session".
 * 2. This file stays inside the repository root. Vitest loads a custom
 *    provider in each worker through its module runner, and jsdom workers
 *    cannot load one from outside the root.
 *
 * Attribution follows V8's counters, which reset each time a test file's
 * coverage is taken. In a shared worker that would credit a module's top-level
 * code to whichever file loaded it first, so the report would change from run
 * to run; `scripts/coverage-overlap.mjs --record` therefore runs every test
 * file isolated (`NDX_TEST_ISOLATE_ALL=1`), which makes recording slower than
 * `test:coverage`, and each file is credited with every line it ran. Several
 * files vitest ran as one batch share one key, joined with ",".
 *
 * @module tests/per-test-coverage-provider
 */

import stock, { nodeBuiltin, stockCoverageUrl } from "./v8-coverage-provider.mjs";

stock.getProvider = async () => {
  // Main process only: workers never call getProvider, so they never load the
  // provider class or vitest/node. Built-ins come through nodeBuiltin, as in
  // v8-coverage-provider.mjs, so no test file's fake of them can reach here.
  const { mkdir, readFile, writeFile } = await nodeBuiltin("node:fs/promises");
  const { join, relative } = await nodeBuiltin("node:path");
  /** Forward-slash path of `file` relative to `root`. */
  const rel = (root, file) => relative(root, file).split("\\").join("/");
  const { V8CoverageProvider } = await import(stockCoverageUrl("@vitest/coverage-v8/dist/provider.js"));
  const { lineHits } = await import("../scripts/coverage-lines.mjs");

  class PerTestCoverageProvider extends V8CoverageProvider {
    async generateCoverage(options) {
      const root = this.ctx.config.root;
      /** @type {Record<string, Record<string, number[]>>} */
      const perTest = {};
      for (const [projectName, byEnvironment] of this.coverageFiles.entries()) {
        const project = this.ctx.getProjectByName(projectName);
        for (const [environment, byTestFiles] of Object.entries(byEnvironment)) {
          for (const [testFiles, coverageFile] of Object.entries(byTestFiles)) {
            const raw = JSON.parse(await readFile(coverageFile, "utf8"));
            const map = await this.convertCoverage(raw, project, environment);
            const key = testFiles.split(",").map((t) => rel(root, t)).join(",");
            const entry = (perTest[key] ??= {});
            for (const file of map.files()) {
              if (!this.isIncluded(file)) continue;
              const covered = [...lineHits(map.fileCoverageFor(file).toJSON())].filter(([, n]) => n > 0).map(([line]) => line);
              if (covered.length === 0) continue;
              const name = rel(root, file);
              entry[name] = [...new Set([...(entry[name] ?? []), ...covered])].sort((a, b) => a - b);
            }
          }
        }
      }
      await mkdir(this.options.reportsDirectory, { recursive: true });
      await writeFile(join(this.options.reportsDirectory, "per-test.json"), JSON.stringify(perTest));
      return super.generateCoverage(options);
    }
  }

  return new PerTestCoverageProvider();
};

export default stock;

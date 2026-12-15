---
id: "1882c1b1-40b6-4fe3-b1b5-3a300105dc51"
type: "task"
title: "Measure root suites with subprocess coverage, set a floor for packages/core, and add the per-test overlap report"
slug: "measure-root-suites-with-subprocess"
summary: "Reports how much of the command-line layer the tests cover, which is unmeasured today, and adds a report showing which tests overlap."
description: "Measure the root suites with vitest's `coverage.autoAttachSubprocess` so CLIs spawned by tests/e2e are measured (review measured packages/core at 74.7% lines, scripts at 54.3%). Add a coverage floor for packages/core in the style of `tests/vitest-coverage.mjs`. Add a per-test-file recorder (a coverage-provider wrapper overriding `generateCoverage` to convert each test file's raw coverage separately; the module must live inside the repo root so jsdom workers can load it, and must reuse the stock runtime module object rather than a copy, or shared workers lose their inspector session) and a script beside `scripts/coverage-lines.mjs` that prints overlap. Correct the \"Root suites are not measured\" paragraph in TESTING.md.\n\nRule from the design owner: coverage runs as its own command, and the ordinary test runs stay unchanged. Root coverage, its floor and the recorder run only under `pnpm test:coverage` / `run-all-tests.mjs --coverage` or the new script. Do not set `coverage.enabled` in any vitest config. `pnpm test`, `run-all-tests.mjs` without `--coverage` and hench's test gate must select and run exactly what they do today, at the same speed. Do not edit `.github/workflows/**` and do not raise any job, gate or test timeout. If the work cannot be done within this rule, stop and say so.\n\nReference: docs/analysis/test-review-2026-12/ holds the review's one-off scripts (per-test-provider.mjs, root-config.mjs, analyze.mjs, root-an.mjs). Read its README for the two recorder pitfalls. Write supported versions; do not import from that folder.\n\nKnown failures you do not own: tests/unit/git-preflight.test.js, packages/hench/tests/integration/rollback.test.ts (.env), and an intermittent hench unhandled ERR_INVALID_STATE FileHandle error. Required tests: tests/e2e/cli-dev.test.js and tests/integration/scheduler-startup.test.js."
acceptanceCriteria:
  - "`pnpm test:coverage` writes a coverage report for the root suites that includes packages/core and scripts lines executed in spawned CLIs"
  - "A floor for packages/core fails `test:coverage` when line coverage drops below it"
  - "A documented script prints, for a package, covered lines by number of covering test files, test files with no unique line, and file pairs with 90% or more identical coverage"
  - "The recorder works for the web package's jsdom tests and for non-isolated shared workers"
  - "TESTING.md describes root-suite coverage and the overlap script"
priority: "medium"
source: "ndx-capture"
---

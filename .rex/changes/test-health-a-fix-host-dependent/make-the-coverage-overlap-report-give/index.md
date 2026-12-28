---
id: "c7f7c9b0-c749-4716-bf5d-b3a4fd2420c0"
type: "task"
title: "Make the coverage overlap report give the same result on every run"
slug: "make-the-coverage-overlap-report-give"
shortTitle: "Reproducible coverage overlap report"
summary: "The report that shows which test files cover the same code gives slightly different answers each time it runs, so later cleanup could act on noise. This makes it give the same answer every time, at the cost of a slower recording run."
description: "Review of PR #1172 (comment 7915604324): pnpm coverage:overlap <package> --record gives different results on unchanged code. Three lang-kit recordings on #1207 (379 tests passing each time) listed different test files with no unique line. Cause: V8's counters reset each time a test file's coverage is taken, and most package files run in the shared isolate: false project (tests/vitest-isolation.mjs), so a module's top-level lines go to whichever test file loaded it first in that worker. Forcing isolation on for the recording (vitest --isolate) gave byte-identical reports on two lang-kit runs, and moved the numbers (lang-kit: 7 of 23 files with no unique line).\n\nMake --record run every test file isolated, including the files in the shared projects, without changing isolation for plain test or test:coverage runs. Update TESTING.md and the header of tests/per-test-coverage-provider.mjs, which document the first-import attribution, and say that recording is slower. Test health B's figures are re-measured with this report before its consolidation starts."
acceptanceCriteria:
  - "Two consecutive `pnpm coverage:overlap <package> --record` runs on unchanged code print identical reports, shown for lang-kit and rex"
  - "Recording runs every test file isolated, including files in the shared `isolate: false` projects; plain test runs and `test:coverage` keep their isolation settings"
  - "TESTING.md and the header of tests/per-test-coverage-provider.mjs no longer say a module's top-level code is credited to the first file that imported it, and say that recording is slower"
  - "No assertion is dropped, no test is skipped, and no timeout or coverage floor is changed"
priority: "medium"
---

---
id: "c42d9d48-03ad-403f-9f48-73895a043135"
type: "task"
title: "Bring the root rex-criteria test up to date with the tests map's called-helper rule"
slug: "bring-the-root-rex-criteria-test-up-to"
shortTitle: "Update the root rex-criteria test for called helpers"
summary: "One cross-package test still expects the tests map to blame a test for a helper it never calls. This updates the test's sample so it really calls the helper, and its text check so it accepts the new advice-only ending."
description: "Task 8184deae (work commit f150a876e) made the tests map leave out a helper's behaviours when the test never calls the helper function, and added \"; advice only: the map reads tests and their helpers, not the product code they run\" to the end of every `Tier mismatch:` warning. The product code is right. One root test is out of date because of it: `tests/integration/tests-findings-rex-criteria.test.js`, the test \"reads a tier mismatch with several behaviours, one in a helper, past the listed cap\". Its sample test imports `run` from `../helpers/run.js` but never calls it, so the helper's `execFile` is now left out: 7 behaviours, where the test expects 8.\n\nMake exactly these two edits, in that one test, and nothing else:\n1. The sample test text (the `\"tests/unit/many.test.ts\"` string) calls `run()` inside its `it` (for example `await run();`), so the helper's `execFile` counts again. The helper's text (`\"tests/helpers/run.ts\"`) stays as it is.\n2. The check `expect(f.text).toMatch(/; 3 more not listed, 8 in all$/)` becomes an exact check of the new ending: `expect(f.text).toMatch(/; 3 more not listed, 8 in all; advice only: the map reads tests and their helpers, not the product code they run$/)`. It still requires 3 and 8 and stays anchored at the end. Nothing weaker.\n\nEvery other assertion in that test stays as it is: `(execFile, tests/helpers/run.ts:2)`, both rex criteria, and `isGeneratedCriterion`. No other test, test file, product source, docs, config, register or changeset changes.\n\n### How to work\nThe test runs against built `dist/`: build sourcevision and rex first. Run the one file in the foreground: `pnpm vitest run tests/integration/tests-findings-rex-criteria.test.js` (or the repo's documented equivalent). Show it fails before the edits and passes after. Stage the file by name. Never run `ndx`, `init`, `sourcevision` or any analyzer, and never commit `.sourcevision/` output. Do not use `--no-slot`. If a command is refused, you may use another plain, allowed command for the same harmless step and must report it; if the refusal protects something, or you are unsure, stop. If any other test in the file fails, stop and report it."
acceptanceCriteria:
  - "In \"reads a tier mismatch with several behaviours, one in a helper, past the listed cap\", the sample test calls `run()`, and the finding still names `(execFile, tests/helpers/run.ts:2)` and counts 8 behaviours."
  - "The ending check requires exactly `; 3 more not listed, 8 in all; advice only: the map reads tests and their helpers, not the product code they run` at the end of the finding text."
  - "`tests/integration/tests-findings-rex-criteria.test.js` passes in full, and the diff touches only that file (plus PRD state)."
priority: "high"
tags:
  - "testing"
  - "sourcevision"
---

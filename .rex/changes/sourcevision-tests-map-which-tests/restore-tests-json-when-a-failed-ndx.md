---
id: "e8b0dbb1-9c39-47ce-b3f4-7a4b7d2b0405"
type: "task"
title: "Restore tests.json when a failed ndx refresh is rolled back"
slug: "restore-tests-json-when-a-failed-ndx"
shortTitle: "Refresh rollback restores the tests map"
summary: "When refreshing the analysis fails, the tests map goes back to its earlier version with the other results, so they keep matching each other."
description: "This change made the analyzer write `.sourcevision/tests.json`, but core's two refresh lists do not name it. After a failed `ndx refresh`, zones.json, imports.json and callgraph.json are restored while tests.json keeps the failed run's content, so they can disagree.\n\n- Add `tests.json` to `SOURCEVISION_SNAPSHOT_FILES` in `packages/core/refresh-validate.js` and to `SOURCEVISION_DASHBOARD_INPUT_FILES` in `packages/core/refresh-artifacts.js`.\n- Do not add it to `STEP_OUTPUT_FILES`: it is optional. A failed tests-map step removes the file without failing the analysis, so a refresh must not fail because it is missing.\n- When there was no tests.json before the refresh, keep the rollback's existing behaviour for such files (it restores only files it captured). Do not change that behaviour for any file.\n- Check whether the exported dashboard needs tests.json (`copySourcevisionData` in `packages/core/export.js` has a similar list). If nothing the exported viewer loads reads its content, leave it out and say why in the run summary.\n- Leave the other files missing from these lists (classifications.json, config.json, legacy.json) as they are; name them in the run summary.\n\nTests: extend `tests/unit/refresh-validate.test.js` and `tests/unit/refresh-artifacts.test.js`; add no new test file. Cover: a refresh that fails after writing a new tests.json gets the old content back byte for byte; no tests.json before the refresh behaves as for the other files; the analyze step and the completion check pass without tests.json; the artifact manifest lists it, present and absent.\n\nPatch changeset for `@n-dx/core`. Do not edit `packages/core/assistant-assets*`, CLAUDE.md, AGENTS.md or `.claude/settings.json`."
acceptanceCriteria:
  - "A refresh that fails after writing tests.json restores the previous tests.json, shown by a test"
  - "With no tests.json before the refresh, rollback treats it as it treats the other files, shown by a test"
  - "A refresh does not fail because tests.json is missing, shown by a test"
  - "The dashboard artifact manifest lists tests.json, whether or not it exists"
  - "The run summary says whether the exported dashboard needs tests.json, and why"
priority: "medium"
tags:
  - "core"
  - "testing"
---

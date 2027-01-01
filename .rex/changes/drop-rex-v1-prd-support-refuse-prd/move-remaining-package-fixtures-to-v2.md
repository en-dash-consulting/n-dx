---
id: "0fbdb0a6-5d19-42a6-a126-16e70a4f570b"
type: "task"
title: "Move remaining package fixtures to v2 and drop the NDX_INIT_LAYOUT=v1 test default"
slug: "move-remaining-package-fixtures-to-v2"
shortTitle: "Move remaining package fixtures to v2; drop NDX_INIT_LAYOUT=v1 default"
summary: "Finishes moving the test suites to the current PRD format and removes the switch that made every test start on the old format."
description: "Stage 1, last step. Convert the remaining v1 fixtures: sourcevision (about 9 test files), graview (3), graview-face (2) and llm-client (2). Check each hit first; some use \"feature\" or \"epic\" in an unrelated sense.\n\nThen delete the v1 test default: `process.env.NDX_INIT_LAYOUT = \"v1\"` and its comment in `tests/hermetic-harness.mjs` (about line 189; #1258 moved it there from the old `tests/setup-session-env.js`). Also remove:\n- the now-redundant per-spawn clears added in earlier tasks\n- `NDX_INIT_LAYOUT: undefined` in `tests/e2e/cli-init.test.js` (about line 1117) and in `packages/rex/tests/e2e/cli-init.test.ts`\n\n`INIT_LAYOUT_ENV` itself stays in rex until stage 2. Run the whole workspace suite once with the default gone, to catch any fixture the earlier tasks missed."
acceptanceCriteria:
  - "tests/hermetic-harness.mjs no longer sets NDX_INIT_LAYOUT, and no test, helper or harness sets it"
  - "TESTING.md's note that the harness gives fixtures a v1 tree (about line 1275) is replaced by how to build a v1 fixture through the helper"
  - "No suite builds a v1 tree except through the v1-fixture helper or tests listed for stage-3 deletion"
  - "No test is deleted in stage 1; the workspace test count is unchanged or higher"
  - "The full workspace test run passes (pnpm test at the root), including cli-dev.test.js and scheduler-startup.test.js"
  - "No product code changes"
priority: "high"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "v1-removal"
  - "tests"
blockedBy:
  - "2b6de98b-641a-494e-a018-2200c52a85f6"
  - "e09707bc-3101-4c6e-bf02-850b309469e7"
  - "ac4ebc66-9766-42b5-bc90-de7260f88508"
---

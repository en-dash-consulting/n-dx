---
id: "81171884-128a-407f-93fc-e537e43f2485"
type: "task"
title: "Move root test fixtures and shared test helpers to v2 PRDs"
slug: "move-root-test-fixtures-and-shared"
shortTitle: "Plan-tile test fixtures move to v2 PRDs"
summary: "Makes the repository-wide end-to-end and integration tests build their sample projects in the current PRD format, so they keep passing once the old format is refused."
description: "Stage 1 (no user-visible change). About 44 files under tests/ (e2e and integration) build a v1 PRD: they run `rex add epic|feature` on a project that `tests/setup-session-env.js` inits as v1 (`NDX_INIT_LAYOUT=v1`), or write `.rex/prd_tree/` by hand (tests/e2e/cli-export.test.js:45). Convert each to a v2 tree: `rex add` with type change/task, or copy `packages/rex/tests/fixtures/v2-tree`. Each converted spawn clears `NDX_INIT_LAYOUT` itself; the global default goes in the final fixture task.\n\nAdd one test-only helper that writes a v1 tree on purpose (prd_tree/ files, no CLI), for the tests that need a v1 source: migration, `rex import-bundle` of a v1 bundle, and the refusal tests coming in stage 2. Put it where the root and package suites can both import it.\n\nLeave tests whose subject is v1 behaviour or migration on v1, through that helper."
acceptanceCriteria:
  - "No file under tests/ calls `rex add epic` or `rex add feature`, or writes prd_tree/, except through the v1-fixture helper"
  - "The v1-fixture helper exists and is used by every root test that still needs a v1 tree, each marked with why"
  - "tests/e2e/cli-dev.test.js and tests/integration/scheduler-startup.test.js pass, and the root e2e and integration suites pass with no test deleted"
  - "No product code changes"
priority: "high"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "v1-removal"
  - "tests"
---

---
id: "ac4ebc66-9766-42b5-bc90-de7260f88508"
type: "task"
title: "Move web test fixtures and the Playwright fixture project to v2 PRDs"
slug: "move-web-test-fixtures-and-the"
shortTitle: "Move web test fixtures and Playwright fixture project to v2"
summary: "Makes the dashboard's tests, including the browser tests, run against the current PRD format, which is the only format real projects use."
description: "Stage 1. About 100 test files under packages/web/tests build v1 PRDs. Two of them set the init layout explicitly:\n- `packages/web/tests/e2e-ui/helpers/fixture-project.ts:112` forces `NDX_INIT_LAYOUT=v1` unless `options.v2`, then runs `rex add epic`. Only 1 of 12 Playwright specs passes `v2: true`. Make v2 the only fixture: seed a change and a task, return their ids in place of `epicId`/`taskId` (rename the fields), and drop the `v2` option.\n- `packages/web/tests/integration/server-teardown-children.test.ts:123` sets `NDX_INIT_LAYOUT: \"v1\"`.\n\nSpecs and unit tests that assert v1-only views (Plan's `v1Tiles`, v1 smart-add, `{layout: \"v1\"}` responses) are listed in the task log for deletion in stage 3, alongside the code; they are not converted. Draft PR #1235 (navigation.spec.ts) may land first; rebase on it rather than redo it."
acceptanceCriteria:
  - "fixture-project.ts has no `NDX_INIT_LAYOUT` and no `v2` option, and every Playwright spec runs against a v2 fixture"
  - "server-teardown-children.test.ts no longer sets `NDX_INIT_LAYOUT`"
  - "Web unit, integration and Playwright suites pass; tests of v1-only views are listed in the task log, not deleted yet"
  - "No product code changes"
priority: "high"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "v1-removal"
  - "tests"
  - "web"
blockedBy:
  - "81171884-128a-407f-93fc-e537e43f2485"
---

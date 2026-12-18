---
id: "baa3ab8d-3233-4321-89a7-c97efb7b92f4"
type: "task"
title: "Make the workspace coverage command run on every suite it selects, Desktop included"
slug: "make-the-workspace-coverage-command"
shortTitle: "Wire Desktop into the coverage run"
summary: "The command that measures test coverage across the whole project stops with an error because one package, Desktop, has no coverage script. This adds one and a check that catches the same gap before a long run starts."
description: "Codex review of #1207 (must-fix, package.json:21). `pnpm test:coverage` runs `node scripts/run-all-tests.mjs all --coverage`; `resolveLabels(['all'])` selects `desktop` because it has a `test` script, and `suiteFor` then runs `pnpm --filter @n-dx/desktop run test:coverage`, which fails with ERR_PNPM_RECURSIVE_RUN_NO_SCRIPT. Give @n-dx/desktop a `test:coverage` script that runs through `scripts/run-vitest-bind-aware.mjs desktop` with the shared coverage setup the other packages use (`tests/vitest-coverage.mjs`, and a floor no lower than what Desktop measures today), and add a manifest check that fails fast when any suite `--coverage` selects lacks a `test:coverage` script (a unit test over the real manifests, and a pre-run check in run-all-tests). Patch changeset for @n-dx/desktop if its package.json changes."
acceptanceCriteria:
  - "`node scripts/run-all-tests.mjs all --coverage --list` selects desktop, and `pnpm --filter @n-dx/desktop run test:coverage` runs Desktop's tests through the bind-aware runner and writes packages/desktop/coverage/"
  - "A test fails when any suite that --coverage selects has no `test:coverage` script, and run-all-tests refuses such a selection before running anything"
  - "No existing test is skipped, weakened or deleted, and no timeout is raised"
priority: "high"
tags:
  - "test-health"
  - "review-followup"
  - "coverage"
---

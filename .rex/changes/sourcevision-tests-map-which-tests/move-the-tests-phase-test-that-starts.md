---
id: "9a874cb6-d9f8-4d64-845d-36152b872b7b"
type: "task"
title: "Move the tests phase test that starts git to the integration tier"
slug: "move-the-tests-phase-test-that-starts"
shortTitle: "Move the git-starting tests phase test"
summary: "One of the new unit tests really starts git, which unit tests may not do. Moving it to the integration tests keeps the same check without breaking that rule."
description: "`packages/sourcevision/tests/unit/analyzers/tests-map.test.ts` has a test that starts git: `describe(\"runTestsPhase\")`, \"fails as an ordinary phase error, removing the old tests.json, when callgraph.json is missing\". `runTestsPhase` updates the manifest, which reads the git commit, branch and remote. The unit-tier guard (`tests/unit-tier-guard.mjs`, TESTING.md#unit-tier-guard) refuses that.\n\nWhat to do:\n- Move that one test to `packages/sourcevision/tests/integration/analyze-fast-static-only.test.ts`, into the block `describe(\"sv analyze --fast: tests.json\")`, which already tests how this phase fails. Keep its name, its setup and all three assertions: the error is a `PhaseError`, it is not a `PhasePrerequsiteError`, and the old tests.json is gone. Follow that file's own way of making and removing its temp directory if it has one.\n- Remove the test, its `describe` and the imports only it used from `tests-map.test.ts`. Change nothing else in either file.\n\nDo not add a row to `tests/unit-tier-register.md`, and do not change the guard, its code check, `tests/wall-clock-assertion-inventory.md` or any product code. No changeset: only tests change.\n\nHow to work: run tests in the foreground. Commit before any long suite. Stage the two files by name. Never run `ndx`, `init`, `sourcevision` or any analyzer. Do not use `--no-slot`. If a command is refused, you may use another plain, allowed command for the same harmless step and must report it; if the refusal protects something (sandbox, network, config, files outside the worktree), or you are unsure, stop.\n\nKnown failures on this branch that are not this task's; leave them alone and name them if they appear:\n- `tests/e2e/unit-tier-register-policy.test.js`: its code check reads sample code inside strings in `tests-map.test.ts` as real waits. It is being fixed on another branch. The line numbers it prints can shift with this task.\n- `tests/e2e/wall-clock-inventory-policy.test.js`, when the only file it names is `tests/unit/unit-tier-guard.test.js`.\n- `packages/hench/tests/unit/process/validation-slot-dir.test.ts`: depends on speed.\n- `packages/web/tests/unit/viewer/view-label-layout.test.ts`: failed once in a full run, passes alone."
acceptanceCriteria:
  - "`tests-map.test.ts` passes with the unit-tier guard on, and starts no process"
  - "The moved test runs in `tests/integration/analyze-fast-static-only.test.ts` with the same three assertions and passes"
  - "Only those two test files change: no register row, no exemption and no product code"
priority: "high"
tags:
  - "sourcevision"
  - "testing"
---

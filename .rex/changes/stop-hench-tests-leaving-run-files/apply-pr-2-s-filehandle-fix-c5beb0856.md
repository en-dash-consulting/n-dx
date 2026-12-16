---
id: "4be5d119-5595-429a-9e35-50cceb0096f3"
type: "task"
title: "Apply PR 2's FileHandle fix (c5beb0856, 304990c29) to main's hench tests"
slug: "apply-pr-2-s-filehandle-fix-c5beb0856"
shortTitle: "Apply PR 2's FileHandle fix to main's hench tests"
summary: "Makes five hench test files close the run files they open, reusing a fix already written for another pull request, so the hench tests stop failing at random on Node 26."
description: "Apply the change from commits c5beb0856 and 304990c29 (read them with `git show c5beb0856 -- packages/` and `git show 304990c29 -- packages/`; both are reachable from this repository) to main, adapting it where main differs:\n\n1. Add `packages/hench/tests/helpers/run-lifecycle.ts` as in c5beb0856: `startRun` wraps `initRunRecord` and remembers the run; `endStartedRun` ends it with `finalizeRun` (autonomous, no rollback, `skipFullTestGate`). Import it directly, not through `tests/helpers/index.ts`.\n2. In `tests/unit/agent/analysis/escalation.test.ts`, `run-record-loop-position.test.ts`, `run-record-model-provenance.test.ts` and `session-decision.test.ts` (all under `packages/hench/tests/unit/agent/`): use `startRun` in place of `initRunRecord`, and call `await endStartedRun()` first in the `afterEach` that removes the temp folder.\n3. In `tests/unit/agent/shared-lifecycle.test.ts`, the test \"does not print the events it records\": end its run with `finalizeRun` inside a `finally`, as 304990c29 leaves it.\n\nDo not touch `shared-lifecycle-log-fallback.test.ts`: main's 11fe9a74b already closes its handle. Change no file under `packages/hench/src/`. Do not silence the error, ignore unhandled errors in the Vitest config, or pin Node. Do not change `vitest.config.ts` or any setup file. Do not copy those commits' `.rex/changes/test-health-b-consolidate-near/state.yaml` edits; that folder does not exist on main."
acceptanceCriteria:
  - "`packages/hench/tests/helpers/run-lifecycle.ts` exports `startRun` and `endStartedRun`, matching c5beb0856"
  - "escalation, run-record-loop-position, run-record-model-provenance and session-decision start runs through `startRun` and call `endStartedRun()` before removing their temp folder"
  - "shared-lifecycle's \"does not print the events it records\" ends its run with `finalizeRun` in a `finally`"
  - "No file under `packages/hench/src/`, no Vitest config or setup file, and not `shared-lifecycle-log-fallback.test.ts` is changed"
  - "The five edited test files pass: `pnpm --filter @n-dx/hench exec vitest run` on them"
priority: "high"
tags:
  - "hench"
  - "tests"
  - "node26"
---

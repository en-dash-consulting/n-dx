---
id: "485dbb43-c856-413d-ae4a-ff6fb9138172"
type: "task"
title: "Record run files opened at a test file's module scope in the hench run-file guard"
slug: "record-run-files-opened-at-a-test-file"
shortTitle: "Guard records module-scope run files"
summary: "Starts the guard's per-file record as soon as each test file begins loading, so a run file opened outside any test is still caught, and adds a test that proves it."
description: "`packages/hench/tests/setup-run-file-guard.ts` sets `state.current = []` only in `beforeAll`. A test file's module-scope code runs during collection, after the setup file executes but before `beforeAll`, so a run file opened there (e.g. top-level `await open(\"body.events.jsonl\", \"w\")`) is never recorded and its leak passes the guard.\n\nFix: initialise the per-file list when the setup file executes (setupFiles run once per test file, before that file is collected), keep it through `beforeAll` (which still reads `testFile` from `expect.getState().testPath`), and keep the worker-wide `fs.promises.open` wrapper installed once per worker. `afterAll` behaviour (settle, quarantine, error text) stays as it is.\n\nAdd a module-scope leak to the negative controls: a fixture mode in `tests/fixtures/run-file-guard/` that opens a run file at module scope and never closes it, and a case in `tests/integration/run-file-guard.test.ts` that expects that file to fail, naming the path. The existing `leak`, `close` and `late-close` cases must still behave as before.\n\nDo not silence the GC error, ignore unhandled errors, or pin Node. Tests only; nothing under `src/` changes."
acceptanceCriteria:
  - "A run file opened at a test file's module scope and left open fails that test file in the guard's afterAll, naming the path and the test file"
  - "tests/integration/run-file-guard.test.ts has a module-scope leak case that fails without the fix (checked by reverting the setup-file change) and passes with it"
  - "The existing leak, close and late-close cases still behave as before"
  - "The fs.promises.open wrapper is still installed once per worker"
  - "The full hench suite passes with the guard on Node 26, outside hench's sandbox"
priority: "medium"
tags:
  - "hench"
  - "tests"
  - "node26"
source: "codex-review-1217"
---

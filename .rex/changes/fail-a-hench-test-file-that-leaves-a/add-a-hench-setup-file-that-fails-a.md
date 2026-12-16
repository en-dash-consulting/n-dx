---
id: "33f316be-33a7-4a2f-b9f3-22bbf5390adf"
type: "task"
title: "Add a hench setup file that fails a test file leaving a run-log or events FileHandle open"
slug: "add-a-hench-setup-file-that-fails-a"
summary: "A small test-setup check that notices when a hench test file leaves a run's files open and fails that file straight away, on every operating system."
description: "Add a setup file to hench's Vitest config, appended to the existing `setupFiles` (never replacing them: they give tests a temp ndx home). It wraps `fs.promises.open` and calls `syncBuiltinESMExports()` from `node:module` so named imports of `open` see the wrapper; it records each FileHandle opened on a path ending `.events.jsonl` or under `.run-logs/` ending `.log`, keyed by the test file that opened it (`globalThis.__vitest_worker__?.filepath` or Vitest's equivalent). In `afterAll` it lets just-ended streams settle briefly, then fails that file if any of its recorded handles has `fd !== -1`, naming the path and the test file. No `lsof` or other platform tool: it must work on macOS, Linux and Windows. Tests that `vi.mock(\"node:fs/promises\")` bypass it; `shared-lifecycle-log-fallback.test.ts` already asserts its handle's `fd` is -1. Do not silence the GC error, ignore unhandled errors, or pin Node. A working diagnostic version exists in the notes: `node26-leak-pr1208-points-2-3.md` and PR 2's `fh-probe` (preload.mjs). Ship as its own PR after #1208.\n\nBlocked until #1208 (the FileHandle test fix) merges: the guard fails the five test files that #1208 fixes, so it cannot land before them. Unblock by setting this task back to pending once #1208 is on main."
acceptanceCriteria:
  - "A setup file appended to packages/hench's Vitest `setupFiles` fails a test file, in that file, when it leaves a `.events.jsonl` or `.run-logs/*.log` FileHandle open at its end"
  - "Negative control: a test that deliberately leaves such a handle open makes the guard fail (e.g. a fixture file run through Vitest in a test that expects the failure), and closing the handle makes it pass"
  - "The check uses no lsof or other platform tool; it relies only on Node APIs"
  - "The full hench suite passes with the guard on, on Node 22 and Node 26"
  - "The cost of the guard on a full hench run is measured and stated in the PR"
priority: "medium"
tags:
  - "hench"
  - "tests"
  - "node26"
---

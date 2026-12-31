---
id: "b2f9009b-41f9-4959-b7de-ffed02901eeb"
type: "task"
title: "Name the owning file in unit-test guard failures"
slug: "name-the-owning-file-in-unit-test"
summary: "The error for a broken test rule will name the file that caused it, and say when that differs from the file that was running."
description: "attempt() in tests/unit-tier-guard.mjs charges every call to s.file, the file active in the worker. In a shared worker (isolate: false) work left behind by one file is charged to the next. 99305280-ccc9-4f3e-8aed-8c5eeb7a2ad1 found a real case. Track the file that started the work, and name it.\n\nHOW, tried on Node 22.23.5 and 26.14.0 with this repository's vitest: hold an AsyncLocalStorage in the worker-wide guard state and run each file's suite inside it from the setup file, `aroundAll(async (runSuite) => { await als.run(rel, runSuite); })`. The owner was right in beforeAll, beforeEach, tests, concurrent tests and afterAll, and for a leaked timer, a leaked chain of file reads and a leaked child's close event that ran while the next file was active.\nDo NOT use enterWith at the top of the setup file: on Node 22 it charged the next file's imports to the previous file, and on Node 26 it had no effect.\nCode at a test file's top level, and its imports, run outside aroundAll, so they have no owner.\nCheck that aroundAll does not put a hook timeout on the whole file.\n\nRULES:\n1. Owner is the active file: everything as today, message included.\n2. Owner is another file: the violation still fails the run. The message says which file started it and which was running, and tells the reader to fix the first. It must not say the running file is at fault or that it is a unit test that should move. The running file's register rows do not excuse it, and it is not added to that file's `observed`, so it cannot keep one of its rows alive.\n3. No owner: the message names the running file only as the one running, says the starter is not known, and says it may be that file's own top-level code or something left by an earlier file. It fails as today.\n4. Timers: record the owner when the timer is set, since they are judged later.\n5. Recording (NDX_UNIT_TIER_RECORD): record the owner, and have scripts/unit-tier-register.mjs charge the owner, so a leak never writes a row for an innocent file.\nA file outside the unit tier that is running is still not guarded; do not widen that here.\n\nTests: extend tests/e2e/unit-tier-guard.test.js, which runs fixtures through a real vitest, with two files in one shared worker in a fixed order. Control the leak with an event the second file triggers, not a sleep. Cover a leaking integration file and a leaking unit file. Update the header comment and TESTING.md#unit-tier-guard in a few lines."
acceptanceCriteria:
  - "A fixture where one file leaks a spawn into the next fails with a message naming the leaking file as the one to fix"
  - "An unknown owner is reported as unknown"
  - "A leaked spawn still fails the run"
  - "A file's own violation in a test or hook reads as it does today"
  - "The running file's register rows neither excuse a leaked call nor are kept alive by one"
  - "Recording charges a leaked call to the file that started it"
  - "The unit-tier register's results are unchanged for files that do not leak"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
blockedBy:
  - "99305280-ccc9-4f3e-8aed-8c5eeb7a2ad1"
---

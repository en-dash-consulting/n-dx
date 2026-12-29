---
id: "24f7c4b8-8bed-4ed8-9a2a-5d1d41bb24ef"
type: "task"
title: "Run the stop-dashboard-and-wait deadline tests on fake timers so the unit-tier guard passes"
slug: "run-the-stop-dashboard-and-wait"
shortTitle: "Stop-dashboard-and-wait deadline tests: fake timers for unit guard"
summary: "A new test from the main branch really waits for its time limits to run out, which our rule for fast tests forbids. This makes it simulate the clock, so it checks the same behaviour without waiting."
description: "packages/web/tests/unit/helpers/stop-dashboard-and-wait.test.ts came in with main (#1226) and trips the unit-tier guard (tests/unit-tier-guard.mjs, \"sleeps\") on this branch, and shows as unregistered in `node scripts/unit-tier-register.mjs record`:\n\n- \"rejects naming the tree kill when it does not finish within the bound\": the stand-in taskkill never closes, so terminateProcessTree's own 5000 ms timer is left running.\n- \"rejects naming a descendant that outlives the wait, after the dashboard itself exits\": stopDashboardAndWait polls with a real 100 ms setTimeout.\n\nUse vitest fake timers for the tests that run into their time limit (these two, and \"rejects naming the dashboard exit when the dashboard ignores SIGTERM\", which really waits out 50 ms), advance the clock past the limit, and restore real timers in afterEach. Attach the rejection expectation before advancing the clock so no rejection goes unhandled. Faking must cover Date and setImmediate too, because the helper's deadline reads Date.now() and the stand-ins exit through setImmediate.\n\nChange only this test file. Do not change the helper, the guard or the register."
acceptanceCriteria:
  - "All six tests in packages/web/tests/unit/helpers/stop-dashboard-and-wait.test.ts pass with the unit-tier guard active."
  - "The tests that reach a time limit use fake timers, and real timers are restored after each test even when it fails."
  - "Every existing assertion, error pattern and time limit stays as it is; no test is skipped, moved or removed."
  - "node scripts/unit-tier-register.mjs record reports 0 unregistered, 0 stale and 0 missing, with no row added to tests/unit-tier-register.md."
  - "Only that test file changes."
priority: "medium"
tags:
  - "tests"
  - "test-health"
---

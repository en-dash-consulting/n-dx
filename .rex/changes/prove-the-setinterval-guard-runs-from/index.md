---
id: "43656802-fef6-4686-bfa0-0dcc67641c07"
type: "change"
title: "Prove the setInterval guard runs from the config, and catch a restarted interval in the timer tests"
slug: "prove-the-setinterval-guard-runs-from"
shortTitle: "Close the review gaps in the timer tests"
summary: "The new safety check could have been switched off without any test noticing, and two timer tests had stopped catching one kind of bug. Both gaps are closed, so the fix stays in place."
intent: "Two review comments on PR #1290, both reproduced on 31 Dec 2026.\n\n1. `packages/web/tests/unit/setup/real-interval-guard.test.ts` imports `packages/web/tests/setup/real-interval-guard.ts`, whose top level runs the check. So \"ran as a setup file for this test file\" fills in `intervalHistory.current` itself, and all four tests pass with the guard removed from `setupFiles`. Move the helper (`checkSetIntervalIsReal`), its types and the worker history into a module that does nothing on import apart from reading or creating the history on `globalThis`. It must not be named `*.test.ts`. The setup file imports it and runs the check; the test imports only that module, never the setup file. Update the comments that point at the setup file if they need it.\n\n2. `vi.getTimerCount()` misses an interval that is cleared and restarted for each subscriber: the count stays at one, but the next tick keeps being postponed. The old spy caught it.\n   - `packages/web/tests/unit/viewer/tick-timer.test.ts`, \"shares a single setInterval across multiple subscribers\": keep the count check and stagger the subscriptions under fake time. Subscribe one listener, advance 500 ms, subscribe another, advance 500 ms, and assert each fired exactly once at the original 1-second mark.\n   - `packages/web/tests/unit/viewer/batched-tick-dispatcher.test.ts`, \"subscribes to onTick only once regardless of registration count\": same gap, seen when `registerTickUpdater` unsubscribes and re-subscribes on every registration. Keep the count check and stagger the registrations the same way, asserting that the updaters ran at the original 1-second mark.\n   - `use-live-tick.test.ts` needs no change: neither its old nor its new version catches a restart, so nothing was lost there.\n\nDo not spy on a timer function under fake timers. Test-only: change no file under any `src/` directory except temporarily, to check that a mutation is caught, and restore it. The existing changeset `.changeset/web-real-interval-guard.md` covers this; edit it only if it becomes wrong, and add no second one."
acceptanceCriteria:
  - "With real-interval-guard.ts removed from setupFiles, real-interval-guard.test.ts fails"
  - "real-interval-guard.test.ts does not import the setup file, directly or indirectly"
  - "The guard still fails a file that starts with a leaked setInterval and names the file that leaked it, in node and jsdom files"
  - "The tick-timer test fails if onTick clears and restarts the interval for each new subscriber, and still fails if a second interval is started"
  - "The batched-tick-dispatcher test fails if the dispatcher re-subscribes to onTick on every registration, and still fails if a second interval is started"
  - "No test spies on setInterval or clearInterval under fake timers"
  - "The whole web test suite passes"
  - "tests/e2e/cli-dev.test.js and tests/integration/scheduler-startup.test.js pass"
  - "No test is skipped, weakened or deleted, no timeout is raised, and no file under any src/ directory changes"
  - "pnpm exec changeset status --since=origin/main exits 0 once committed"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
discoveredFrom: {"item":"c22127fb-7eae-4410-afa2-f9df0a2b0ef4"}
tags:
  - "web"
  - "flaky-test"
  - "ci"
source: "ndx-capture"
---

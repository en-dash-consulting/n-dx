---
id: "1d788def-4c6d-476e-88c1-f86fc17da908"
type: "change"
title: "Hold the clock in the daily spend-cap tests"
slug: "hold-the-clock-in-the-daily-spend-cap"
shortTitle: "Hold the clock in daily-cap tests"
summary: "Two tests of the daily spend limit could fail when run around midnight. Holding the clock keeps them on one day."
intent: "Codex review of PR 1315 found that the two \"counts the fix against the daily cap\" cases in packages/hench/tests/integration/pair-review.test.ts (the it.each with the earlier-run record) can fail around midnight. The earlier run's startedAt is taken from the real clock. If local midnight passes before the last spend check, ledgerSpendTodayUsd correctly drops that run, but the test still counts it in daySpend, so a fourth session starts where three are expected.\n\nFix: in those two cases only, hold the clock at local noon of the current day with vi.useFakeTimers({ toFake: [\"Date\"] }) and vi.setSystemTime, before the earlier run is created. Fake only Date, because the loop needs real timers. Restore the real clock in teardown (afterEach or an equivalent that also runs when the test fails), so later tests see the real clock. Say in one short comment why the clock is held.\n\nEdit only this test file: no product code, no other test, no changeset (a test-only change needs none). Keep every existing assertion, margin and timeout. Check with: pnpm --filter @n-dx/hench exec vitest run tests/integration/pair-review.test.ts, and the hench typecheck. Run no full suite."
acceptanceCriteria:
  - "Both daily-cap cases run with Date held at local noon, and no other timer faked"
  - "The real clock is restored after each case, also when it fails"
  - "The cases pass when the real clock crosses local midnight while they run, and no assertion, margin or timeout changes"
touches:
  - "7dcba8e2-05e4-42bd-9172-4e146c692916"
priority: "high"
discoveredFrom: {"item":"722ccef7-644a-4efe-8ee1-d2366807a113"}
source: "Codex review of PR 1315"
---

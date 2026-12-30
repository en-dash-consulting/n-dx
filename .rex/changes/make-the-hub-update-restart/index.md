---
id: "f602f2f1-ee1f-4f6c-8fee-5762c460bcf6"
type: "change"
title: "Make the hub update-restart integration test deterministic on main"
slug: "make-the-hub-update-restart"
shortTitle: "Fix the flaky hub update-restart test"
summary: "A test of how the hub brings work back after an update sometimes fails on main for no real reason: it reads the order two helper processes happen to start in, not the order the hub started them. It should check the hub's own order, so it fails only when that order is actually wrong."
intent: "`packages/web/tests/integration/hub-update-restart.test.ts:188` (\"brings back a held loop and a queued task, and runs both in order\") failed in \"Tests (Linux, web)\" on main run 50165405006 (646f03d66, a docs-only commit) and on #1226's run 50203162394 (4bdacb07a). It passed on main 3ca256f14, so it is nondeterministic. The test came in with 06960f902 (task 96182bc0, change 66458e52 \"Sealed Mac app that updates itself at a quiet moment\"). Folded into draft PR #1235 on the user's choice. CI does not run Playwright; this is a vitest integration test that CI does run. Rules: never skip, weaken or delete a test; never raise a timeout; patch changeset only if product code changes."
acceptanceCriteria:
  - "hub-update-restart.test.ts passes about 30 local repeats in a row, and asserts the hub's dispatch order rather than child process start order"
  - "No test is skipped, weakened or deleted, and no timeout is raised"
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
priority: "high"
discoveredFrom: {"item":"96182bc0-5793-401e-b315-0d73f1448bcb"}
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "web"
  - "hub"
  - "flaky-test"
source: "navigation-spec lane 2026-12-17 (hub request, user chose #1235)"
---

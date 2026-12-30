---
id: "b486a94c-536a-405c-9286-5763db6dcc97"
type: "task"
title: "Move main's plan-queue route test to the integration tier so the unit-tier guard passes"
slug: "move-main-s-plan-queue-route-test-to"
shortTitle: "Plan-queue route test: move to the integration tier"
summary: "A new test from the main branch opens a real local server, which our rule for fast tests forbids. This moves it to the group of tests that may do that, without changing what it checks."
description: "packages/web/tests/unit/server/routes-hench-plan-queue.test.ts came in with main (#1235). Its beforeEach opens a real server with listen(0, \"127.0.0.1\"), so the unit-tier guard (tests/unit-tier-guard.mjs, \"listens\") fails all 13 tests on this branch. TESTING.md says a route test that opens a real listener belongs in the integration tier, and the other routes-hench-* tests already live in packages/web/tests/integration/server/.\n\nMove the file there with git mv. The folder depth is the same, so the relative imports should not change. Check for anything that lists the file by path (vitest configs, policy tests, registers, docs); PRD text that records history stays as it is. Test move only: no product code, no new register row or guard exception, and no changeset for a move nobody outside the repo sees unless a check asks for one."
acceptanceCriteria:
  - "packages/web/tests/integration/server/routes-hench-plan-queue.test.ts exists, the copy under tests/unit/server/ is gone, and git records it as a rename."
  - "All 13 tests pass in the new place with every assertion unchanged; none is skipped, merged or removed."
  - "No row is added to tests/unit-tier-register.md, the guard is unchanged, and node scripts/unit-tier-register.mjs record web reports 0 unregistered, 0 stale and 0 missing."
  - "No config, policy test or doc still points at the old path."
priority: "medium"
---

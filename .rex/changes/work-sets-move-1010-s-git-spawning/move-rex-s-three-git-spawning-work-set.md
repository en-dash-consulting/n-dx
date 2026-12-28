---
id: "1bfdf837-00a8-4a85-95dd-c73e34a87d33"
type: "task"
title: "Move rex's three git-spawning work-set unit tests to tests/integration"
slug: "move-rex-s-three-git-spawning-work-set"
shortTitle: "Move work-set git tests to integration"
summary: "Three rex test files for branch work sets start git, which unit tests may no longer do. Move those tests to the integration folder unchanged, so they keep running."
description: "The unit-tier guard (tests/unit-tier-guard.mjs, policy in TESTING.md \"Unit-tier guard\") fails these in packages/rex with spawns-git. (1) tests/unit/core/work-set-earlier-use-spawns.test.ts: git mv the whole file to tests/integration/work-set-earlier-use-spawns.test.ts. (2) tests/unit/store/branch-naming-git-timeout.test.ts (a fake hanging git on PATH via vi.stubEnv, skipIf win32): git mv it to tests/integration/branch-naming-git-timeout.test.ts. (3) tests/unit/core/change-next-task.test.ts: move only the describe \"findNextWorkTask with a workspace\" (4 tests; its git-repo setup is what spawns) into a new tests/integration/change-next-task-workspace.test.ts with the helpers it needs; the rest of the file stays a unit test. Fix relative imports after the move. Keep each test's body and assertions as they are. Do not add rows to tests/unit-tier-register.md, do not skip, weaken or delete a test, and do not raise any timeout. These tests call rex functions that run git in-process, not one of our CLIs, so the hermetic spawn policy does not apply; none has a darwin condition, so scripts/lib/macos-tests.mjs needs no entry (check tests/integration/macos-tests.test.js still passes). Verify: `pnpm --filter @n-dx/rex exec vitest run tests/unit` passes with the guard on, and the moved integration files pass."
acceptanceCriteria:
  - "work-set-earlier-use-spawns and branch-naming-git-timeout live under packages/rex/tests/integration/ and pass"
  - "change-next-task's 'findNextWorkTask with a workspace' tests live in tests/integration/change-next-task-workspace.test.ts and pass; the rest of change-next-task.test.ts stays in tests/unit"
  - "pnpm --filter @n-dx/rex exec vitest run tests/unit passes with no UnitTierViolation and no new register row"
  - "Same test count before and after; nothing skipped, weakened or deleted; no timeout raised"
priority: "high"
run: {"models":{"claude":"claude-opus-5-5"}}
tags:
  - "rex"
  - "tests"
---

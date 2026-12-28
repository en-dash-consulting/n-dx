---
id: "d7ebbb45-76d0-409b-a665-76a515a47ade"
type: "task"
title: "Make cli-work-identity check the branch field, not the whole identity line"
slug: "make-cli-work-identity-check-the"
shortTitle: "cli-work-identity: assert on the branch field only"
summary: "Fixes a test that wrongly fails when a checkout's folder is named after its branch, a common way to name worktrees."
description: "`tests/e2e/cli-work-identity.test.js` > \"ndx work identity line\" > \"names the project's branch, not the branch of the checkout n-dx runs from\" (line ~89) does `expect(line).not.toContain(ndxBranch)` over the whole identity line. That line is `ndx <version> · <CLI path> · <project dir> · <branch>`, so when the n-dx checkout's folder name contains its own branch name (e.g. worktree `.claude/worktrees/test-health-a-host-fixes` on branch `test-health-a-host-fixes`), the CLI path matches and the test fails even though the branch field is correct (`feature/identity`). Seen on 2026-12-14 in the split worktree. The test predates this stack (f4ab3bbc0). Host-dependent by this stack's definition.\n\nFix: split the identity line on its separator (the test already uses `SEP`) and assert on the branch field: it equals `feature/identity`, and it is not the n-dx checkout's branch. Keep the protection: the line must report the temp repository's branch, never the branch n-dx runs from. Prove it: the test passes when run from a worktree whose folder name contains its branch name (e.g. create a temp worktree of this repo named after its branch, or show by a unit-level check of the parsing that a path containing the branch no longer trips it), and it still fails if the CLI reported the n-dx checkout's branch in the branch field.\n\nFiles you may edit: tests/e2e/cli-work-identity.test.js only. Required tests: tests/e2e/cli-dev.test.js and tests/integration/scheduler-startup.test.js."
acceptanceCriteria:
  - "The test asserts on the identity line's branch field, not a substring of the whole line"
  - "The test passes when run from a checkout whose folder name contains its branch name"
  - "The test still fails if the branch field names the n-dx checkout's branch instead of the project's"
priority: "medium"
source: "split PR #1195 test run"
---

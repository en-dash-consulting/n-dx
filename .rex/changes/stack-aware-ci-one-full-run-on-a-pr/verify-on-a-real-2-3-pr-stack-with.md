---
id: "5c231b01-4d3b-4367-afa0-a3cd8e98ae70"
type: "task"
title: "Verify on a real 2-3 PR stack with stack-verified required: whole-stack merge, partial merge, and a mid-stack force push"
slug: "verify-on-a-real-2-3-pr-stack-with"
shortTitle: "Verify required stack-verified on a real stack"
summary: "With the new check required on main, exercise every merge path on a real stack, including a rewrite in the middle of the stack, before anything old is removed."
description: "Use the next real 2-3 PR stack (PR B's stack is a candidate). The 16 checks are still required, so this check is about stack-verified's own behaviour; the 16 still need their runs on each PR until step 7 of the rollout.\n\nCheck each row of the expected-behaviour table and record the run ids in docs/contributing/stack-ci.md:\n- Whole stack after a green ci:run on the top PR: stack-verified present on every PR head.\n- Merge only PR 1 when the top PR's run covered PR 1's current commit: stack-verified present on PR 1.\n- Merge only PR 1 when the top PR never ran: stack-verified absent, merge blocked.\n- Force-push PR 2 (atomic restack) after the top PR's run: PR 2's new head has no stack-verified; ci:run on the top PR again restores it.\n- Push PR 1 while the top PR's run is in flight: PR 1 stays unmarked."
acceptanceCriteria:
  - "Every row of the expected-behaviour table is observed on a real stack and recorded with run ids"
  - "A mid-stack force push leaves the rewritten PR unmarked until the top PR runs again"
priority: "medium"
tags:
  - "ci"
  - "stacked-prs"
  - "operator"
blockedBy:
  - "bc5a8383-d976-44c3-9726-1904f8b4504a"
---

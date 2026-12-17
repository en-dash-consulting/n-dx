---
id: "57dab125-20d4-43b2-b6b1-94fe1753bb18"
type: "task"
title: "Keep the earlier-use recovery warning across a temporary blocked or deferred status"
slug: "keep-the-earlier-use-recovery-warning"
shortTitle: "Keep recovery warning across temporary status"
summary: "When a branch is reused in a fresh clone, rex warns about open tasks that may still belong to it. Today, a task that is briefly blocked while another task is added loses that warning permanently; it should come back once the task is unblocked."
description: "Review thread on packages/rex/src/core/work-set.ts:421. readoptUnits filters the earlier units by isActionableStatus, so blocked and deferred tasks drop out. assignToBranch then persists that filtered list with recordWorkSetReadopt (branch.<name>.ndxWorkSetReadopt), at work-set.ts:590-606. Scenario: in a fresh clone (no ndxWorkSetBase marker), task A appears in earlierUse.readopt; mark A blocked; run `rex branch add B`; mark A pending again. A's recovery warning never returns, because the recorded marker no longer lists it. Fix: keep every unfinished id (not completed, cancelled or deleted) in the persisted marker until it is re-added or finished. Filter only the suggested `rex branch add` command (and any count that implies those ids can be added now) while a task cannot be assigned. rex branch show, rex next, get_next_task and ndx work all read the same rule, so keep one reader. Add the regression to packages/rex/tests/e2e/cli-branch-earlier-use.test.ts: blocked, then add B, then pending, and the warning is back."
acceptanceCriteria:
  - "The persisted readopt marker keeps an earlier unit that is blocked or deferred when another unit is added, and drops it only once it is re-added or completed, cancelled or deleted"
  - "While such a unit is blocked or deferred, the suggested `rex branch add` command leaves it out; once it is pending again, the warning and the suggestion name it"
  - "cli-branch-earlier-use.test.ts covers blocked → rex branch add B → pending, and the warning returns"
  - "Existing work-set, branch and next tests pass unchanged"
priority: "high"
---

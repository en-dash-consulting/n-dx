---
id: "c3ac3865-d558-4264-a5fc-a8856dc7748e"
type: "task"
title: "Work sets: a live branch keeps its set after the default branch takes in its rows"
slug: "work-sets-a-live-branch-keeps-its-set"
description: "Hal's should-fix on #1010. earlierUseRows (packages/rex/src/core/work-set.ts) treats every row that named the branch in state.yaml at its fork point (the merge-base with the default branch) as an earlier use of the name. Once the default branch holds the live branch's own rows (a squash-merge with tasks still open, or a stacked child landing first) and the developer merges or rebases onto it, the merge-base moves, every row reads as earlier use, hasAssignments goes false, rex branch show says no work set and ndx work picks from the whole PRD. With a true merge commit a plain fetch is enough. Decision (operator, 2026-12-14): record a per-branch-instance marker in git config at assign time, plus a warning where the marker is missing. When rex branch add or MCP assign_to_branch first assigns to a branch, record that branch's fork point in the checkout's git config under the branch's own section (for example branch.<name>.ndxWorkSetBase=<sha>). Git deletes a branch.<name> section with the branch and moves it on git branch -m, so a re-created branch starts without it. earlierUseRows reads rows at the recorded fork point when the marker is present and that commit still exists, and at the current merge-base otherwise, as now. Where the marker is missing (a fresh clone, another machine) and every row naming the branch reads as earlier use while some of them are still open, rex next, get_next_task, rex branch show and ndx work (single run, --auto, --loop) say so and point at rex branch add to re-adopt. hench's run and loop paths also print the earlier-use line they now drop (nextV2Selection). Do not add git spawns on a selection where no row in the tree names the branch: skip the earlier-use read entirely then. Any hench access goes through src/prd/rex-gateway.ts within its export ceiling."
acceptanceCriteria:
  - "Hal's trigger is covered by a test: feat/x holds t1 done and t2 pending, the default branch takes in both rows with t2 open, feat/x merges the default branch, and rex next, get_next_task, rex branch show and ndx work still narrow to feat/x's set with t2 in it"
  - "The merge, delete and re-create test still passes: a branch cut again under a merged name starts with no work set"
  - "Without the git config marker, a branch whose rows all read as earlier use while some are open gets a warning naming rex branch add on rex next, get_next_task, rex branch show and ndx work; a test covers it"
  - "A selection on a branch that no row names spawns no git process for the earlier-use read"
  - "The marker's key and why it lives in git config are documented next to the earlier-use rule, and a patch changeset for each changed package describes the fix"
  - "pnpm --filter @n-dx/rex test and pnpm --filter @n-dx/hench test pass"
priority: "high"
---

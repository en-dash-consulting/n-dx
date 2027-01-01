---
id: "874a3b63-18a8-4af3-8b6b-efc3856892e3"
type: "task"
title: "Work sets: warn about open earlier-use tasks on a branch with no fork-point marker, also when assigning"
slug: "work-sets-warn-about-open-earlier-use"
description: "Implements the review's recommended option for this change (operator decision, 2026-12-14: (b) plus (a) limited to the no-marker case). (b) In assignToBranch (packages/rex/src/core/work-set.ts), when the checkout records no ndxWorkSetBase marker for the branch and the earlier-use read finds open units the call does not adopt, the assign report names them and the 'rex branch add <ids>' command that takes them back; rex branch add prints it and MCP assign_to_branch returns it. (a) In branchWorkState, drop the !state.hasAssignments gate on readopt: when the earlier-use read used the merge-base (no marker at the time of the read) and some earlier units are open, readers warn, naming rex branch add. Because assignToBranch now records the marker, keep the warning working after that first assignment: record on the marker that it was written while open earlier units existed (for example a second key branch.<name>.ndxWorkSetReadopt listing their ids, cleared once each is adopted or finished), or an equivalent, so rex next, get_next_task, rex branch show and ndx work keep naming them until they are re-added or done. Keep the wording 'if they are this branch's' so a re-created branch whose old branch left open tasks is not told they are its own."
acceptanceCriteria:
  - "With no marker, feat/x's rows taken in by main with t2 open and feat/x merged with main, rex branch add t3 names t2 and the rex branch add command that takes it back, in text and in MCP assign_to_branch's result"
  - "After that assignment, rex next, get_next_task, rex branch show and ndx work still name t2 with rex branch add, until t2 is re-added or finished"
  - "An e2e test in packages/rex/tests/e2e/cli-branch-earlier-use.test.ts covers the scenario and fails on the code before this task"
  - "The patch changeset work-set-fork-point-marker.md (and work-earlier-use-line.md if hench output changes) describes the behaviour"
priority: "medium"
---

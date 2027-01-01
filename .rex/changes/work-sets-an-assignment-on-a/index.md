---
id: "bfcc74a4-1ee2-4d10-b17d-6b8679789723"
type: "change"
title: "Work sets: an assignment on a markerless branch records the moved merge-base and locks in tasks it already lost"
slug: "work-sets-an-assignment-on-a"
summary: "On a fresh clone, adding any task to a feature branch can permanently hide that branch's earlier open tasks from its work set, with only a mild notice. The fix keeps the \"take them back\" warning until those tasks are re-added."
intent: "Verdict: should-fix (medium). Found by an adversarial review of c3ac3865 (\"a live branch keeps its set after the default branch takes in its rows\").\n\nFailure scenario: on a fresh clone or another machine (no `branch.feat/x.ndxWorkSetBase`), feat/x's rows were already squash-merged into main with t2 open, and feat/x has merged main, so its merge-base M2 is main's tip. The operator then runs `rex branch add t3` for new work. assignToBranch (packages/rex/src/core/work-set.ts, the recordWorkSetBase call after the transaction) records M2 as the marker. From then on earlierUseRows reads rows at M2, where t2 names feat/x with the same `since`. So t2 stays out of the set for good. Because t3 gives the branch an assignment, branchWorkState's readopt condition (`!state.hasAssignments`) is false. rex next and ndx work then print only the plain \"1 task ... comes from an earlier branch\" line, never the `rex branch add` warning, and once the marker is recorded the warning cannot come back.\n\nReachable: rex branch add or MCP assign_to_branch on a branch with no marker whose merge-base already moved. That includes every feature branch already in flight when this build ships.\n\nCovered? No. The e2e test (cli-branch-earlier-use) only re-adds the lost task itself.\n\nOptions:\n(a) Emit the readopt warning whenever some earlier unit is open and the marker is missing, or the marker was recorded while the read already held open earlier units, not only when hasAssignments is false. Cheap; may warn for a re-created branch whose old branch left tasks open (acceptable, the warning says \"if they are this branch's\").\n(b) In assignToBranch, when the marker is absent and the read found open earlier units the call does not adopt, print the readopt warning in the assign report too. Small change; tells the operator at the moment they lock the state in.\nRecommend (b), plus (a) limited to the no-marker case, by dropping the `!hasAssignments` gate. Decision for the operator: whether \"every row reads as earlier use\" stays the trigger, or \"an open earlier row and no marker\" does."
acceptanceCriteria:
  - "With no ndxWorkSetBase marker, feat/x's rows taken in by main with t2 open, and feat/x merged with main, `rex branch add t3` names t2 and the `rex branch add` command that takes it back, in text output and in MCP assign_to_branch's result"
  - "After that assignment, rex next and ndx work still report t2 as an open earlier-use task that may be the branch's own, naming `rex branch add`, rather than only the plain earlier-use line"
  - "An e2e test in packages/rex/tests/e2e/cli-branch-earlier-use.test.ts covers the scenario and fails on the current code"
touches:
  - "7de075e7-b519-4f53-a17d-d0eea465530b"
priority: "medium"
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
source: "ndx-adversarial-review"
---

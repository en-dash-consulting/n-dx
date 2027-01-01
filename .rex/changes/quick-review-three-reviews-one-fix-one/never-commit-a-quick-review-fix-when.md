---
id: "d9395c09-6581-410a-927d-427b96cedb91"
type: "task"
title: "Never commit a quick review fix when the run is stopped before its tests pass"
slug: "never-commit-a-quick-review-fix-when"
shortTitle: "Quick review fix: stop before tests pass, no commit"
summary: "If you stopped a run while its tests were still deciding, a fix those tests rejected was committed anyway. It is now left in your files for you to look at, and not committed."
description: "Must-fix review comment on PR 3, reproduced twice with `autoCommit` on and a full test gate that rejects the fix: once with the run aborted during the check of the fix, once aborted while the gate ran. The run failed, and `git show HEAD:feature.ts` held the rejected fix.\n\nIn `finalizeRun` (`packages/hench/src/agent/lifecycle/shared.ts`) an aborted signal skips `undoQuickFix`, and `settleAfterTestGateFailure` then commits the fix, which still counts among `runRepairFiles`. The branch for a gate stopped while it waited for the validation slot (\"Interrupted while queued for the validation slot\") ends in the same place without any test.\n\nWhen the run was stopped and the full test gate did not pass with a standing fix in the tree, hold the fix the way a failed undo does: `fix.held` with a reason that says the run was stopped before the full test gate passed with the fix, its findings deferred, its patch saved first when that works, nothing of it staged. Nothing then commits it, `settleAfterTestGateFailure` and the commit-prompt path included, and the task goes back to pending. Do not undo it: a stop should end quickly, and the files are there for a person. Give `StandingQuickFix` a way to hold next to `undo`, and use one path for both branches.\n\n`run.error` must still say first that the gate failed or was interrupted, then name the fix's files and any saved patch. Review repairs that are not the fix's files keep their present handling. When a review pass changed the fix's files (so no undo is offered), keep today's behaviour and its test.\n\n**Tests** in `tests/integration/quick-review.test.ts`, each failing before the change: aborted in the check with a gate that rejects; aborted while the gate runs (a gate that waits about a second); stopped while waiting for the slot, with another holder of it; each with `autoCommit` on and off. Each checks that no commit holds the fix, the index is clean of it, the working tree still has it, the task is pending, and the error names the files. An abort after the gate passed still commits as today.\n\nExtend the existing quick review fix changeset. Update the sentence in `docs/guide/configuration.md` that lists when a run ends as failed."
acceptanceCriteria:
  - "A run stopped before the full test gate passes commits and stages nothing of the quick review fix"
  - "The error says the run was stopped and names the fix's files"
  - "The files stay in the working tree and the task goes back to pending"
priority: "high"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-3"
source: "ndx-capture"
---

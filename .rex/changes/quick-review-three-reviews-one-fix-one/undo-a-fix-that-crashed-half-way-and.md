---
id: "f53edaf8-4ca0-424a-a079-e273cb7c98d5"
type: "task"
title: "Undo a fix that crashed half way, and offer a test re-run again"
slug: "undo-a-fix-that-crashed-half-way-and"
summary: "A quick fix that crashed partway could be committed if its check also failed to run. It is now undone. You are also asked again whether to re-run a failed test when a later review changed the fix's file."
description: "Three findings of a fresh review of \"Never commit an unfinished or rejected quick review fix\", all reproduced.\n\n**1. A half-written fix is committed when nobody stopped the run.** The fix session exits 1 in the middle of an edit, validation passes, and the check then cannot run either, for example because both calls hit a usage limit. `unfinished` only counts when the run was stopped (`packages/hench/src/agent/lifecycle/quick-review-step.ts`), so the fix is committed and the run completes. Undo such a fix as a failed one is undone: its session did not finish and no check passed it. The task then goes on with its own work. The reason names both failures. A session that did not finish but whose check ran and passed stays as today, and so does a finished fix whose check could not run.\n\n**2. The prompt to re-run a failed gate is gone when a review pass changed the fix's file.** In an attended run, `holdsQuickFix` in `finalizeRun` (`shared.ts`) skips `promptTestGateFailure` for a `laterChange` as it does for a stop. Before, a person could answer \"rerun\" and a flaky gate then passed and completed the task. Ask as before when the run was not stopped. Hold the fix only once the gate has finally failed: the answer was not a re-run, or the attempts ran out. Whatever the answer, a fix the gate rejected is not committed.\n\n**3. Holding a fix during the post-task tests loses the task's staged version.** With `autoCommit` off the held files are taken out of the index with `git reset`, including the version the agent had staged before the fix. \"Put the files back\" with `git checkout -- <file>` then gives the version from before the task, and the task's work in that file is only in the patch. Put the index back to what it held before hench staged the fix, so the task's own version stays staged, as after a stop during the check.\n\n**Tests**, failing before the change: the crash with a check that cannot run, with the gate on and skipped and `autoCommit` on and off, which completes with the task's own work in HEAD; the attended flaky gate after an overlapping review pass, answered with a re-run (completes, both changes committed) and with an abort (held); a stop during the post-task tests, after which the index holds the task's version. Update the changesets, `docs/guide/configuration.md` and the quick review paragraph in `packages/hench/AGENTS.md` where their words are now wrong. That paragraph has a size budget (`tests/e2e/agents-md-size-budget.test.js`)."
acceptanceCriteria:
  - "A fix whose session did not finish is never committed unless its check passed"
  - "An attended run still offers to re-run a failed test gate after a review pass changed the fix's file"
  - "Holding a fix leaves the version the task had staged in the index"
priority: "high"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-3"
source: "ndx-capture"
---

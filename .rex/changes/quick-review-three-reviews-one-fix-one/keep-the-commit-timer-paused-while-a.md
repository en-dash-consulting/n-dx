---
id: "a8fb1031-75cc-4f42-9b6c-4908bd0efc01"
type: "task"
title: "Keep the commit timer paused while a quick fix waits for the full test gate"
slug: "keep-the-commit-timer-paused-while-a"
shortTitle: "Keep the commit timer paused while a fix waits"
summary: "With the optional commit timer on, a quick review fix could be committed before the final tests had accepted it. The timer now waits until the run has decided about the fix. Two small mistakes around a fix that is set aside, and around projects inside a larger repository, are corrected too."
description: "Found by a third fresh review, all reproduced. Three small, separate corrections.\n\n**1. The timer commits a fix the gate then rejects.** `cliLoop` in `packages/hench/src/agent/lifecycle/cli-loop.ts` pauses the timer (`hench.commitMsgTimeoutMs`) around the quick review step and resumes it right after. A standing fix is still waiting for the review pass and the full test gate then. When the timer fires during either, and the fix is staged, it commits the fix; the gate fails and the run says the fix was left in the tree although `HEAD` holds it. When only the task's work is staged, the commit moves `HEAD` and the fix can no longer be undone, so a task that would have completed fails. Resume the timer only when the step left no fix in the tree: none standing and none held. `finalizeRun` decides about a fix, and the timer is cancelled before it. Without quick review, or when the step changed nothing, the timer works as before.\n\n**2. A hold turns `git add -N` into a staged empty file.** `restoreIndex` in `packages/hench/src/agent/analysis/file-copies.ts` writes entries back with `git update-index --index-info`, which has no way to say intent-to-add, so a file the agent marked with `git add -N` comes back as a staged empty file, and a plain `git commit` afterwards would commit it. Put such an entry back as intent-to-add. Tell it from a truly staged empty file, which must stay one.\n\n**3. In a project nested in a larger repository, hench's own review report counts as a review repair.** `cli-loop.ts` calls `matchesProjectPath(path, BOOKKEEPING_PATHS)` without the repository prefix when it works out what a reviewer repaired, so `app/.hench/reviews/<id>.json` is recorded as a repair, and since hench commits in nested projects now, it is committed when `.gitignore` does not name it. Pass the prefix, as the quick fix does. `collectPairReviewScope` in `packages/hench/src/agent/analysis/review.ts` has the same omission for what it leaves out of the pair reviewer's diff: correct it too.\n\n**Tests**, failing before the change: a timer that would fire during the review pass with the gate rejecting the fix, once with the fix staged by the review pass (nothing of the fix reaches `HEAD`) and once with it unstaged (the fix is undone, the gate runs again, the task completes); a timer after a quick review that changed nothing still fires; a held fix with the file marked `git add -N` before, and one with a truly empty staged file; a nested project whose `.gitignore` does not name `.hench`, where the report is neither a repair nor committed. Use short timers, and keep the new tests quick.\n\nUpdate the sentence about the timer in the changeset `quick-review-fix.md` and in `packages/hench/AGENTS.md`."
acceptanceCriteria:
  - "The commit timer never commits while a quick review fix waits for the run's decision"
  - "The timer works as before when quick review leaves no fix in the tree"
  - "A held fix leaves a file marked with git add -N as it was marked"
  - "Hench's own review report is never a review repair in a nested project"
priority: "high"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-3"
source: "ndx-capture"
---

---
id: "5eefb715-7b8f-4671-baff-f7256255d784"
type: "task"
title: "Count tracked files that validation rebuilds as part of a quick review fix"
slug: "count-tracked-files-that-validation"
shortTitle: "Quick review fix: count tracked files validation rebuilds"
summary: "When a project commits its built files, testing a quick review fix rebuilds them, and the run then refused to finish because nobody owned those files. They now go with the fix."
description: "Review comment on PR 3. With `autoCommit` on, the executor commits `src.ts` and its matching `built.js`. The fix edits only `src.ts`, then validation rebuilds `built.js` and passes. The fix's file list was read before validation, so the check does not see `built.js` and the uncommitted-work gate refuses the completion because it has no owner.\n\n**Build**, in `testFix` (`packages/hench/src/agent/lifecycle/quick-review-step.ts`) and `runQuickFixSession` (`cli-loop.ts`):\n\n- After each validation of the fix, passed or failed, compare the tree with the state right after the session. A file git tracks that validation changed joins the fix's files: `changedFiles`, the check's diff, the commit and the undo.\n- An untracked file validation created stays as today: not the fix's.\n- Use the same checks as for the session's own files: hench's and rex's bookkeeping paths left out, the checkout unchanged, and a snapshot that cannot be read holds the fix (`fix.held`).\n- The validation after an undo builds the file again from the task's own source. If it still differs from before the fix, the gate says so as today.\n\n**Tests** in `tests/integration/quick-review.test.ts`, beside the existing test for a tracked build and the undo: a successful fix with a tracked `built.js`, `autoCommit` on, where the check's diff shows `built.js`, the fix's commit holds both files and the task completes; the same with an untracked build output, which is in neither. The first must fail on the current code.\n\nAdd one line to the changeset `.changeset/quick-review-fix.md`; no new changeset, no docs change unless a sentence is now wrong."
acceptanceCriteria:
  - "A task whose fix makes validation rebuild a tracked file completes, with that file in the fix's commit"
  - "The check of the fix is shown the rebuilt tracked file"
  - "Undoing the fix puts the rebuilt tracked file back"
priority: "medium"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-3"
source: "ndx-capture"
---

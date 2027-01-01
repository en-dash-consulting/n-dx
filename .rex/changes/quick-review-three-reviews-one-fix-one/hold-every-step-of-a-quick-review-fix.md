---
id: "2740f06c-9f9a-4565-b9da-4b823fd0c334"
type: "task"
title: "Hold every step of a quick review fix to the record taken before the run"
slug: "hold-every-step-of-a-quick-review-fix"
shortTitle: "Quick review fix: hold every step to the pre-run record"
summary: "A quick review fix could run on a branch someone had just switched to, or end with a private file in the task's commit. Every step of the fix is now checked against the state recorded before the run."
description: "Two must-fix review comments on PR 3 and the rest of one on PR 2, all reproduced with the real `cliLoop`.\n\n**1. The fix trusts whatever checkout it finds.** With `autoCommit`, the executor commits on A and somebody switches to B while the reviewers work. `runQuickFixSession` (`cli-loop.ts`) calls `captureRunGitOrigin` at that moment, so B becomes the trusted checkout: the fixer and the check both ran on B, and the fixer overwrote B's `theirs.ts`. The commit guard then refused the commit, but the overwrite stayed.\n\nUse the checkout recorded before the run (`treeBefore.baseline.origin` from `readQuickReviewBaseline`) for the whole fix. When the checkout moved before the fixer starts, start no session: `notStarted` with the reason, findings deferred. Keep the checks made during and after the session, against the same record. Do the same for the work from before the run: derive `preRunWork` from the record instead of `hasPreRunWorkOutsidePrd`'s own unchecked `git status`, and remove that function if nothing else uses it.\n\n**2. Validation can show an ignored file after the check for it.** `testFix` (`quick-review-step.ts`) runs `exposureFailure` before validation only. With a `validate.js` that writes `.gitignore` again without `*.log` when it sees the fixed source, `autoCommit` off, the run completed with the private `local.log` in the task's commit: `stageRunWork` stages what is newly visible. Run the exposure check again after validation and `rebuilt()`, and treat a file shown then as a failed validation (one repair, then the undo). The undo runs validation once more: when ignored files show after that, hold the fix, so the run fails and commits nothing. Make the same check before a fix is accepted after the last check, and after an undo made for the full test gate.\n\n**3. A failed check is free.** Charge the tokens a failed call of the check carries, with the helper the reviewers use (`chargeWhenSettled`).\n\n**Tests** in `tests/integration/quick-review.test.ts`, each failing before the change: the branch switch while the reviewer works (no fixer invocation, every file on B unchanged, both heads where they were); the rebuilt `.gitignore` with `autoCommit` on and off, followed through the task's commit (`git ls-tree` has no `local.log`, its contents are unchanged), once where the repair puts the rule back and once where it does not; a validation that shows the file again after the undo; a check that times out with usage.\n\nCorrect the sentences in `docs/guide/configuration.md` and `packages/hench/AGENTS.md` only where they become wrong. Extend the existing quick review fix changeset."
acceptanceCriteria:
  - "When the checkout moved before the fix starts, no fix session runs and no file there changes"
  - "No file git ignored before the fix is in a commit, also when validation is what made git show it"
  - "Usage carried by a failed check is charged once"
priority: "high"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-3"
source: "ndx-capture"
---

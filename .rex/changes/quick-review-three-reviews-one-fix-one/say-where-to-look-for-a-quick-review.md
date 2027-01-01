---
id: "f8761c5f-28f0-4c2d-b3c6-450f369d3b59"
type: "task"
title: "Say where to look for a quick review fix that was held"
slug: "say-where-to-look-for-a-quick-review"
shortTitle: "Say where to look for a held quick-review fix"
summary: "When a quick review fix fails and cannot be undone, the run said it was not committed. It can already be in the last commit, so the message now says to check the history, the staged files and the working files."
description: "Should-fix review comment on PR 4. A held fix is not always only in the working tree: in the Codex case of `packages/hench/tests/integration/quick-review.test.ts` (an amend), the test asserts `fix.held` and that `git show HEAD:feature.ts` has the broken text. \"The fix failed and was left in the working tree. The run did not commit it.\" lets someone trust a clean tree while the bad change is in the history.\n\nChange these to say that the run stopped before it completed the task, and that the fix may be in the last commit, the index or the working tree, so look at all three:\n\n- `packages/web/src/viewer/views/live-quick-review-model.ts`, the `fix.held` line and its test\n- `formatQuickFix` and, where it makes the same claim, `formatHeldQuickFixRefusal` in `packages/hench/src/agent/analysis/quick-review.ts`; the `quickFixHeld` rule in `run-verdict.ts`\n- the sentence in `docs/guide/configuration.md` that says the run commits none of the fix's files: hench commits none, a commit the Codex session made stays\n- any changeset of this stack with the same claim\n\nThree cases now reach `held`, and the wording must be true for each: the fix failed and could not be undone; the run was stopped before its full test gate passed (`hold`; the fix did not fail); the fix was undone, but git shows files it ignored before (`undone` is set too: the fix is gone, the ignore rules need attention). The live view tests `held` before `undone`, so the third case reads wrongly there today: give it its own line.\n\nKeep the lines short: one sentence for what happened, one for what to do. Cover the three cases in the unit tests of both packages, and the amend case in hench's printed summary."
acceptanceCriteria:
  - "No message says a held fix is uncommitted"
  - "Each message names the last commit, the index and the working tree as places to look when the fix may be there"
  - "The three ways a fix is held each read truthfully in the terminal and on the live page"
priority: "medium"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-4"
source: "ndx-capture"
---

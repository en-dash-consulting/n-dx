---
id: "14693864-f5dd-46ab-8e4a-21b2271b7ddb"
type: "task"
title: "Say only what is known about a quick review fix on the live run page"
slug: "say-only-what-is-known-about-a-quick"
shortTitle: "Live run page quick review fix"
summary: "The run page could say a fix passed the tests when no tests had run, and its data could include the full folder path of your checkout. It now says what really happened, and also when a failed fix was left for you to look at."
description: "Two review comments on PR 4, and the page's side of two changes made below it in the stack.\n\n**1. No claim that tests ran.** `resultOf` in `packages/web/src/viewer/views/live-quick-review-model.ts` says \"The fix was kept. It passed the tests and the check.\" With no `rex.test` set, validation only checks that something changed. Say \"The fix was kept. It passed validation and the check.\" Look for the same claim in the other texts of the step (the walkthrough, the stage names, the hub, the summary) and correct any that says tests passed where only validation is known.\n\n**2. File names used as keys.** `mapTexts` in `packages/web/src/server/routes-live-task.ts` rewrites values only, so `reviewersByFile` keeps keys such as `/repo/src/a.ts` while the finding beside it says `src/a.ts:20`. The answer then shows the checkout's path, and the counts do not match the locations. Rebuild `reviewersByFile` from the findings after their paths are made relative, counting each reviewer once per file, as hench's `countQuickReviewers` (`packages/hench/src/agent/analysis/quick-review.ts`) does. Keep a saved key no finding explains, made relative too. No other part of the answer may hold the checkout's path as a key: check the whole serialized answer in the test, not only the finding.\n\n**3. A fix that is held.** Hench now records `fix.held: { reason, files }` when a failed fix could not be put back, or its files could not be told. Such a run fails and commits none of the fix. The model looks for \"could not be undone\" in `fix.error`, which hench no longer writes. Read `held` instead: say the fix failed and was left in the working tree, that the run did not commit it, the reason, its files and the saved patch when there is one. Keep reading an older record that has only the old error text.\n\n**4. Files from before the run.** `quickReview.preRunFiles` names changed files the reviewers were not shown, because they may hold changes from before the run. List them beside `omittedFiles`, in the same style.\n\n**Tests**: the model's unit tests for each of the four, and the server route's for the second. Update the browser spec's expected text if it uses the old sentence.\n\nAdd the changes to the changeset `.changeset/quick-review-live-run.md` in one or two lines; no new changeset. Keep every sentence short and plain."
acceptanceCriteria:
  - "No text says a fix passed the tests when only validation is known to have passed"
  - "The live task answer holds the checkout's path nowhere, keys included, and its per-file counts match the findings' locations"
  - "A held fix is shown as left in the working tree and not committed, with its reason and files"
priority: "medium"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-4"
source: "ndx-capture"
---

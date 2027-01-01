---
id: "d2195426-3ec9-431c-a087-d8e43f980526"
type: "task"
title: "Skip quick review when git cannot list the new files after the run"
slug: "skip-quick-review-when-git-cannot-list"
shortTitle: "Skip quick review when git cannot list new files"
summary: "If git failed to list the files a task added, the quick reviewers missed them and nobody was told. The quick review is now skipped, and the run says why."
description: "Should-fix review comment on PR 2. `collectQuickReviewDiff` (`packages/hench/src/agent/analysis/quick-review.ts`) reads the untracked files through `listUntrackedPaths` (`review.ts`), which uses `execStdout`: a failed git gives an empty or cut list. With a tracked `a.ts` edited, `new.ts` added and only `git ls-files --others` failing, the diff held `a.ts` alone, `omittedFiles` was empty, and the review looked complete.\n\nRead the NUL-delimited list with `readGit` from `review-repairs.ts` and let its error reach the caller, which already reports why the reviewers saw nothing. Look at every other git read and file read of the collection for the same silence, and close what you find the same way. Leave `listUntrackedPaths` as it is for its other callers: in the rollback an empty list deletes nothing.\n\nTests in `tests/integration/quick-review.test.ts`, failing before the change: only the listing after the run fails (the one before the run works, so this is not the failed-baseline case); no reviewer starts, the task completes, and `quickReview` and the run summary give the reason.\n\nExtend the quick review changeset that already describes the failed read before the run. Correct the sentence in `docs/guide/configuration.md` about git failing before the run so that it covers this too, in as few words."
acceptanceCriteria:
  - "No reviewer starts when git cannot list the files the task added"
  - "The run completes its task and says why there was no quick review"
priority: "high"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-2"
source: "ndx-capture"
---

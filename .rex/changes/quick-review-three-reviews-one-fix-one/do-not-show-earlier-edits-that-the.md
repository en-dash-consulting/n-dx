---
id: "0cc2269c-1040-4184-b669-601aff34778c"
type: "task"
title: "Do not show earlier edits that the task moved to a new file name"
slug: "do-not-show-earlier-edits-that-the"
shortTitle: "Hide earlier edits after a task renames its file"
summary: "If a task renamed a file you had already been editing, your own edits could still be sent to the quick reviewers under the new name. Those new files are now named to the reviewers without their contents."
description: "Follow-up to \"Show quick reviewers only the run's own change\". In `collectQuickReviewDiff` (`packages/hench/src/agent/analysis/quick-review.ts`), a file that held changes before the run and that the task then moves with a plain `mv`, or moves and rewrites so far that git no longer calls it a rename, arrives as a new file. Its contents, the person's earlier edits included, are shown under the new name.\n\n**Build**\n\n- When a path from before the run (`baselineDirty` or `baselineUntracked`) that existed when the run started is no longer on disk, a new file may be that one under another name. Then every file the run added, untracked or `A` in `git diff --name-status`, is named to the reviewers with the pre-run files and not shown. Git's own renames stay as they are now.\n- A path that was already deleted before the run, or the old name of a rename from before the run, was not on disk when the run started, so it does not trigger this. Work out which existed when the baseline is captured, not when the diff is collected.\n- The heading, `preRunFiles` and the summary line must stay true for these files: they may hold earlier changes. Adjust the wording where it says they did.\n- A file the task copies is not covered. Say so in one sentence of the comment, not in the docs.\n- Also in this file: `settleQuickFinding(f:ReviewFinding` has lost the space after the colon. Put it back.\n\n**Tests** with real temporary repositories, in `quick-review-call.test.ts`: a tracked file edited before the run and moved with a plain `mv`; an untracked one moved the same way; a file deleted before the run beside a new file of the task's, which is still shown.\n\nAdd the change to the existing changeset `.changeset/quick-review-own-change.md` in one line. No new changeset."
acceptanceCriteria:
  - "Edits from before the run are not shown when the task moves the file with a plain mv"
  - "New files are still shown when no file from before the run disappeared during it"
priority: "medium"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-2"
source: "ndx-capture"
---

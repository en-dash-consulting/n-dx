---
id: "a809912a-4349-4968-8cb3-fe760a0c4de8"
type: "task"
title: "Show quick reviewers every change of a project inside a larger repository"
slug: "show-quick-reviewers-every-change-of-a"
shortTitle: "Quick reviewers see all changes in a nested project"
summary: "If your project sits inside a bigger repository and a task also changed files outside the project folder, those changes were committed but the quick reviewers never saw them. They now see the whole change."
description: "Found by a fresh review of this stack, reproduced. `collectQuickReviewDiff` (`packages/hench/src/agent/analysis/quick-review.ts`) diffs with the pathspec `.` and lists new files with `ls-files --others` from the project folder. In a project nested in its repository, a run that changed `shared/lib.ts` and added `shared/new.ts` beside the project committed both (`stageRunWork` reads the whole repository), while the reviewers started without them and neither their message nor the record named them.\n\nCollect from the whole repository: `:(top)` for the diff and the name list, and the listing of new files from the repository root. The bookkeeping paths stay relative to the project and excluded there only. The names stay relative to the repository. What was dirty, untracked or ignored before the run is still named or left out, outside the project folder too: `readQuickReviewBaseline` must cover the same ground, since git's `status` prints the whole repository whatever folder it runs in, and the listing of ignored paths must as well.\n\nTests in `tests/integration/quick-review.test.ts` or `quick-review-call.test.ts`, failing before the change: the nested project with a tracked edit and a new file beside it, committed by the run and left uncommitted; an operator's earlier edit and an ignored file beside the project, named and not shown; a project at the repository root, unchanged.\n\nExtend the quick review changeset for this PR by one line."
acceptanceCriteria:
  - "Every file the run changes anywhere in the repository is shown or named to the quick reviewers"
  - "Work from before the run and ignored files outside the project folder are not shown"
priority: "high"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-2"
source: "ndx-capture"
---

---
id: "f8065f8c-1814-4d82-a4d5-72c410544628"
type: "task"
title: "Let a task add new files to a folder git used to ignore"
slug: "let-a-task-add-new-files-to-a-folder"
shortTitle: "Let tasks add new files to a previously ignored folder"
summary: "The guard for private files was too broad: a task that added a new file to a folder git used to ignore could no longer finish. It now protects only the files that were there before the run."
description: "A regression this stack introduced with \"Never show or commit a file git ignored before the run\", found by a fresh review and reproduced. `.vscode/` is ignored and holds a private `launch.json`. The task changes the rule to `.vscode/*` plus `!.vscode/settings.json` and adds `settings.json`. The run fails with \"git ignored before the run\", although `launch.json` stayed ignored all along. The same happens when an ignored `build/` becomes a tracked file `build`, and when an ignored `generated/` is emptied and filled with new source. All three completed before.\n\nThe cause: git lists a wholly ignored folder as one entry, and `readIgnored` (`packages/hench/src/agent/analysis/review-repairs.ts`) takes every later path in it as ignored before the run.\n\nRecord which files were in each ignored folder when the record is made, and take a path as ignored before the run only when it was one of them. Walk the folders with `readdir`, without following links. Bound the walk, per folder and in total, so that `node_modules` costs next to nothing: a folder past the bound, one that cannot be read and a nested repository stay covered as a whole, as now. State the bounds in a comment with what they were measured at; a run's start must not get noticeably slower on this repository (time it before and after). When a path is compared, a file that became a folder, or the reverse, is a new path.\n\nEverything that asks the record gets the finer answer: staging, the refusal, the rollback, fail-forward, the commit timer, what the quick reviewers are shown, the fix session and its check. Names in messages: a folder once when all of it was ignored and shows, otherwise the files.\n\nThe record made when the fix session starts can use the same function.\n\nTests in `tests/integration/unignored-files.test.ts`, failing before the change: the three cases above complete, with the new file committed and no private one; the private file in the same folder still refuses the run when it becomes visible, with the new file beside it; a folder past the bound keeps the present behaviour; the same file name written again counts as the private one. Also a unit test of the walk: links, an unreadable folder, the bound.\n\nCorrect the changeset and the paragraph in `docs/guide/configuration.md` if their words are now too broad."
acceptanceCriteria:
  - "A run that adds a new file to a folder git used to ignore completes and commits it"
  - "A file that was in an ignored folder before the run is still never shown, staged, committed or deleted"
  - "A large ignored folder does not slow the start of a run"
priority: "high"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-3"
source: "ndx-capture"
---

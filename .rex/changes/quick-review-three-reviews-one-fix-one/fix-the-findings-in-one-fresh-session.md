---
id: "6040dd18-fb7d-464a-bf25-968dc5de03a3"
type: "task"
title: "Fix the findings in one fresh session"
slug: "fix-the-findings-in-one-fresh-session"
summary: "One session reads every finding, fixes the real ones and explains the ones it skips, so mistakes are corrected before the work is saved."
description: "Give every must-fix and should-fix finding from all the reviewers, numbered and not merged, to one fresh session of the executor's vendor and model. It is a new session on purpose: that is what the trials tested, and it does not defend its own code. `runExecutorFix` in cli-loop.ts is the closest thing today, but it resumes the work session and takes must-fix findings only.\n\nThe session never commits. Hench takes a copy of each file's state before the session starts, works out what changed afterwards (`snapshotDirtyState`, `diffDirtyState`), and commits the fix with run-scoped trailers through `commitReviewRepairs` when the executor had already committed its work.\n\nA self-mode review that follows resumes the work session, whose transcript knows nothing about this fix. `buildReviewBrief` has to say that these files changed after the session ended, and list them.\n\nThis is the fixer prompt used in the trials. They passed it with `--system-prompt`, sent only the findings as the message, and allowed only the Read, Edit, Grep and Glob tools:\n\n```text\nYou are the engineer who wrote this change. Reviewers sent you findings. Fix the ones that are right.\n\nFor each finding, first read the code it names and decide whether the problem is real. Skip a finding that is wrong or that describes intended behaviour, and say why. For a real one, make the smallest correct fix, in the style of the surrounding code. Fix the cause, not the symptom. Do not refactor, rename or tidy anything else. When two findings describe the same problem, fix it once.\n\nYou can read, search and edit files in the current folder. You cannot run commands. Do not add new test files; change an existing test only when a correct fix makes its expectation wrong. Never leave the code in a state that would not compile.\n\nWhen done, answer with one JSON object and nothing else:\n{\"results\":[{\"n\":<finding number>,\"action\":\"fixed\"|\"skipped\",\"reason\":\"<one sentence>\"}]}\n```\n\nOne line has to change for `ndx work`: the trial's fixer could not run commands. Here it may run the scoped checks for the files it touches."
acceptanceCriteria:
  - "The fix session gets all must-fix and should-fix findings and no not-worth-fixing ones"
  - "Each finding ends as fixed or dropped, and a dropped one carries the session's reason"
  - "With no must-fix or should-fix finding, no fix session starts"
  - "The fix lands in the task's commit, or in its own commit with the run's trailers when the work was already committed, and leaves nothing uncommitted"
  - "Files that were already changed before the run are not committed with the fix"
  - "A self-mode review that follows is told which files the fix changed"
  - "If the session cannot start, the task completes, the findings are deferred and the summary says so"
  - "If the session's final answer cannot be read, or leaves a finding out, that finding is deferred with that reason and never recorded as fixed, and any files the session changed are still handled as a fix"
  - "The fix session's tokens and cost are counted on the run, in the quick review's own cost and by the spend gate, as the reviewers' are"
  - "The help, the configuration guide and the run's output no longer say that quick review only reports findings"
priority: "high"
run: {"tier":"heavy","reviewMode":"pair"}
tags:
  - "quick-review"
  - "pr-3"
source: "ndx-capture"
blockedBy:
  - "f81a26ba-b013-4f38-aaf9-bd0edf743c44"
---

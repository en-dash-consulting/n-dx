---
id: "6040dd18-fb7d-464a-bf25-968dc5de03a3"
type: "task"
title: "Fix the findings in one fresh session"
slug: "fix-the-findings-in-one-fresh-session"
summary: "One session reads every finding, fixes the real ones and explains the ones it skips, so mistakes are corrected before the work is saved."
description: "Give every must-fix and should-fix finding from all the reviewers, numbered and not merged, to one fresh session of the executor's vendor and model. It is a new session on purpose: that is what the trials tested, and it does not defend its own code. `runExecutorFix` in cli-loop.ts is the closest thing today, but it resumes the work session and takes must-fix findings only.\n\nThe session never commits. Hench takes a copy of each file's state before the session starts, works out what changed afterwards (`snapshotDirtyState`, `diffDirtyState`), and commits the fix with run-scoped trailers through `commitReviewRepairs` when the executor had already committed its work.\n\nA self-mode review that follows resumes the work session, whose transcript knows nothing about this fix. `buildReviewBrief` has to say that these files changed after the session ended, and list them.\n\nThis is the fixer prompt used in the trials. They passed it with `--system-prompt`, sent only the findings as the message, and allowed only the Read, Edit, Grep and Glob tools:\n\n```text\nYou are the engineer who wrote this change. Reviewers sent you findings. Fix the ones that are right.\n\nFor each finding, first read the code it names and decide whether the problem is real. Skip a finding that is wrong or that describes intended behaviour, and say why. For a real one, make the smallest correct fix, in the style of the surrounding code. Fix the cause, not the symptom. Do not refactor, rename or tidy anything else. When two findings describe the same problem, fix it once.\n\nYou can read, search and edit files in the current folder. You cannot run commands. Do not add new test files; change an existing test only when a correct fix makes its expectation wrong. Never leave the code in a state that would not compile.\n\nWhen done, answer with one JSON object and nothing else:\n{\"results\":[{\"n\":<finding number>,\"action\":\"fixed\"|\"skipped\",\"reason\":\"<one sentence>\"}]}\n```\n\nKeep the prompt as it is, including that the session cannot run commands. Hench runs the validation after the fix.\n\n## What the first run left open\n\nThe first run (2026-12-30) built the step in three commits, and the Codex pair review left the points below. They are also filed as changes tagged `ndx-adversarial-review`. Finish them here, with the smallest change that works.\n\n1. **No shell for the fix session.** The first version let it run commands, so a grant in the operator's own settings still let it commit. Start it as the trials did. On Claude: only the Read, Edit, Grep and Glob tools exist (`--tools`, not just an allow list), and no MCP servers. On Codex, which always has a shell: the run's sandbox without write access to Git's own folder, if the policy can say that; otherwise keep the HEAD check. Then remove what this makes unnecessary: the Git deny rules, the narrowed Git policy and the answer file. The final message is the answer; all 49 fix sessions in the trials answered that way.\n2. **A rename staged before the run.** The baseline of files that were dirty before the run has to hold both sides of a rename, so neither side lands in the task's commit.\n3. **The operator's files in every repair commit.** Leave files that were dirty before the run out of the commit for all repairs, the self-mode review's too.\n4. **The executable bit.** Compare the bit Git records, which is the owner's, not any execute bit.\n5. **Symlinks.** Read a link as a link, also when its target does not exist, and stage it.\n6. **The commit id on the record.** When the completion amends the fix's own commit, `run.quickReview.fix.commit` has to follow, as `run.review.repairCommit` does.\n7. **Windows.** The test that sets the executable bit cannot pass there; skip that assertion on Windows."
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
  - "The fix session cannot run commands on Claude and never commits, whatever the operator's own settings allow"
  - "A file that was dirty or staged before the run, both sides of a rename included, is in no commit the run makes"
priority: "high"
run: {"tier":"heavy","reviewMode":"pair"}
tags:
  - "quick-review"
  - "pr-3"
source: "ndx-capture"
blockedBy:
  - "f81a26ba-b013-4f38-aaf9-bd0edf743c44"
---

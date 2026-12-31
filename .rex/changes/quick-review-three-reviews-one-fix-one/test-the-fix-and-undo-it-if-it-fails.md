---
id: "dcf5ab79-9869-4608-97d9-a8ec85c5592f"
type: "task"
title: "Test the fix, and undo it if it fails"
slug: "test-the-fix-and-undo-it-if-it-fails"
summary: "A fix that breaks something gets one chance to repair it. If that fails, the fix is undone and the original work is kept."
description: "In the trials a fix broke tests that had passed before: 1 of 8,613 after three reviews and one fix, and 10 of 8,596 when fixing was repeated three times. The trial fixer never saw a test result.\n\nWhen the fix changed a file, run the task's validation again (the `validate` callback the pair rounds use). On a failure, resume the fix session once with the failing output. This repair is shared with the check of the fix: a step gets one repair in total.\n\nIf validation still fails, put back every file the fix session touched from the copies taken before it started: contents, new files and deleted files. Do not use `git checkout` or `git clean` for this, because the task's own work may not be committed yet.\n\n## Notes from the task before\n\n- A fix session only starts when the tree held no changes outside the PRD before the run, so every changed file outside the PRD is this run's. Do not add code that tells the operator's earlier changes apart. The first two attempts at the fix session did that and grew far too big.\n- Keep this inside the quick review step and its fix session. With quick review off, nothing about how a run stages, commits or refuses may change.\n- The executor may have staged its files. The undo writes the working tree only and leaves the index alone.\n- The copies have to cover a file the session changes that was clean before it, which the snapshot of changed files does not list. Its content before the fix is the one in HEAD, or in the index when it is staged. Mode and links count as content.\n- Codex can commit from its shell. If HEAD moved during the fix session and the fix is then undone, still put the files back, and hand them on as files to commit, so no run ends with the broken fix in HEAD.\n- The repair resumes the fix session with the same few tools. It gets the failing output and nothing else.\n- Smallest change that meets the criteria. No new settings."
acceptanceCriteria:
  - "Validation runs once after a fix that changed files and not at all after one that changed none"
  - "A failure is sent to the fix session once, with the failing output"
  - "After a second failure every file the fix touched is byte for byte what it was before the fix, including files it created or deleted"
  - "The user's own uncommitted changes and the task's own work are untouched by an undo"
  - "After an undo the findings are deferred, the run records that the fix was undone and why, and the task still completes"
priority: "high"
run: {"tier":"heavy","reviewMode":"pair"}
tags:
  - "quick-review"
  - "pr-3"
source: "ndx-capture"
blockedBy:
  - "6040dd18-fb7d-464a-bf25-968dc5de03a3"
---

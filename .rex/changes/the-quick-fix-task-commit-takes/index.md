---
id: "1b5746cd-c5e1-46a6-9bc9-8cc14fb15b03"
type: "change"
title: "The quick-fix task commit takes operator files staged before the run"
slug: "the-quick-fix-task-commit-takes"
shortTitle: "Task commit consumes half an operator rename"
summary: "A task can commit the deletion half of a rename you had already staged, leaving the addition half behind."
intent: "Verdict: must-fix\n\nRun with --allow-dirty and autoCommit=false after staging a rename from notes.md to archive.md. The executor creates feature.ts and a pending commit message. The fixer edits only feature.ts. captureBaselineDirty saves only archive.md from the rename line, while listStagedPaths uses --no-renames and returns both archive.md and notes.md. The partial task commit excludes archive.md but includes the staged deletion of notes.md, leaving only the addition of archive.md staged.\n\nEvidence: packages/hench/src/agent/lifecycle/shared.ts:3166"
acceptanceCriteria:
  - "Keep both sides of a pre-run staged rename out of the task and repair commits and preserve the staged rename."
touches:
  - "9af68a23-2d1f-4853-90a0-c81f118aaa6c"
priority: "high"
tags:
  - "ndx-adversarial-review"
  - "severity:high"
source: "ndx-adversarial-review"
---

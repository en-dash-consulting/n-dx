---
id: "5170cefe-7e9a-4165-ad41-d15fdd111170"
type: "change"
title: "The auto-commit handoff strands a valid quick fix beside unrelated pre-run work"
slug: "the-auto-commit-handoff-strands-a"
shortTitle: "Pre-run notes strand the task and quick fix"
intent: "Verdict: must-fix\n\nStart an --allow-dirty run with autoCommit=true, an unrelated untracked notes.md, and quick review enabled. The new handoff disables executor auto-commit. The executor stages feature.ts and supplies the pending message, then the fixer edits only feature.ts. The leftover check discounts the fix and staged work but still reports notes.md as leaked work. It marks the run failed before the commit prompt. Since autoCommit was turned off and the pending message exists, neither standalone repair path is used. HEAD never advances and the completed task work and fix are both left uncommitted.\n\nEvidence: packages/hench/src/agent/lifecycle/shared.ts:4515\n\nThe prior autoCommit path could land the code and repair commits even when the leftover gate refused the run. The new handoff regression test covers a file shared by the task and operator, where refusal is correct.\n\nExpected: Allow the handoff to land the task and its fix while preserving untouched pre-run paths. Continue to catch task edits on a pre-run operator path."
acceptanceCriteria:
  - "With an unrelated untracked operator file, an autoCommit --allow-dirty run lands the task and its quick fix while leaving the operator file untracked. A task edit to a pre-run operator file still cannot be committed."
touches:
  - "9af68a23-2d1f-4853-90a0-c81f118aaa6c"
priority: "high"
tags:
  - "ndx-adversarial-review"
  - "severity:high"
source: "ndx-adversarial-review"
---

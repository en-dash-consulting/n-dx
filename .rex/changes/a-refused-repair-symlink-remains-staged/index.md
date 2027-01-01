---
id: "1e513948-24a6-4745-bd1f-d2fba1adf115"
type: "change"
title: "A refused repair symlink remains staged"
slug: "a-refused-repair-symlink-remains-staged"
shortTitle: "Symlink repair is staged before refusal"
intent: "Verdict: must-fix\n\nAt the repository root, let HEAD track assets/operator.txt and stage its deletion before an --allow-dirty run with autoCommit=false. The executor stages unrelated valid work and writes the pending commit message. After baseline capture, the fixer creates a dangling symlink at assets. finalizeRun calls stageRunWork first. Its exact-name baseline excludes assets/operator.txt, but it runs git add on the new assets symlink. The later stageReviewRepairs check sees the staged deletion under assets and refuses the repair. The refused link remains as an addition in git diff --cached alongside the operator's original deletion.\n\nEvidence: packages/hench/src/agent/lifecycle/shared.ts:4481\n\nThe commit itself is refused. The new test creates the link before baseline capture, so stageRunWork skips it and the test misses the earlier index mutation.\n\nExpected: Check repair pathspecs before any staging can touch them. A refused repair should leave the operator's index as it was before repair staging."
acceptanceCriteria:
  - "A finalizeRun test that creates the symlink after captureBaselineDirty refuses it and verifies that the index under assets contains only the operator's original staged deletion."
touches:
  - "9af68a23-2d1f-4853-90a0-c81f118aaa6c"
priority: "high"
tags:
  - "ndx-adversarial-review"
  - "severity:high"
source: "ndx-adversarial-review"
---

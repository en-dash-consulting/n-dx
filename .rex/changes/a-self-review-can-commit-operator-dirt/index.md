---
id: "76d1038b-47ce-4161-ab5c-aa34810974dc"
type: "change"
title: "A self-review can commit operator dirt the quick fix excluded"
slug: "a-self-review-can-commit-operator-dirt"
shortTitle: "Self-review commits dirt excluded by quick fix"
summary: "When the fix and self-review both touch a file that was already dirty, the repair commit can publish the operator's changes."
intent: "Verdict: must-fix\n\nRun with --allow-dirty, autoCommit=true and self-review, starting with the operator's untracked notes.md. The executor commits feature.ts, then the quick fixer edits both paths and records notes.md only in preRunDirtyFiles. The self-review brief asks the resumed reviewer to read notes.md as part of the fix. If it makes a further correction there and returns a usable report, runAdversarialReviewPass adds notes.md to repairedFiles. runRepairFiles unions that list without checking the baseline. The uncommitted-work gate discounts notes.md, then the repair commit adds the operator's file, despite the quick fix excluding it.\n\nEvidence: packages/hench/src/agent/lifecycle/shared.ts:2098"
acceptanceCriteria:
  - "Use the pre-run baseline for every repair path committed by the run, including paths the resumed self-review changes."
touches:
  - "6eb227af-ffb2-4f39-8f62-d4afbad09a57"
priority: "high"
tags:
  - "ndx-adversarial-review"
  - "severity:high"
source: "ndx-adversarial-review"
---

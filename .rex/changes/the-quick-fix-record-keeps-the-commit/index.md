---
id: "d44ec0c8-1308-4d18-9915-922efd91e4d2"
type: "change"
title: "The quick-fix record keeps the commit SHA that completion replaces"
slug: "the-quick-fix-record-keeps-the-commit"
shortTitle: "Quick-fix commit reference goes stale"
summary: "The run can point to an obsolete fix commit that a fresh clone cannot resolve."
intent: "Verdict: should-fix\n\nOn the normal autoCommit path with a tracked PRD and no remote containing HEAD, the executor commits feature.ts and Hench writes a separate quick-fix commit. commitCompletionMetadata amends that fix commit to add the task's completion files and trailers. finalizeRun replaces run.review.repairCommit when it matches the amended commit but leaves run.quickReview.fix.commit pointing at the old SHA. A fresh clone of the branch cannot resolve the recorded fix SHA, and the current integration assertion passes locally because the old object is still present.\n\nEvidence: packages/hench/src/agent/lifecycle/shared.ts:4585"
acceptanceCriteria:
  - "Update the quick-fix commit reference when completion metadata amends the same commit, and verify the recorded SHA against the landed commit."
touches:
  - "6eb227af-ffb2-4f39-8f62-d4afbad09a57"
priority: "medium"
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
source: "ndx-adversarial-review"
---

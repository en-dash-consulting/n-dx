---
id: "5d6e7390-4bee-4ca3-8b82-a88e76a3d82d"
type: "change"
title: "The repair commit silently omits a new dangling symlink"
slug: "the-repair-commit-silently-omits-a-new"
shortTitle: "Fix commit omits dangling symlinks"
summary: "A task can finish with a symlink repair that Git never received, leaving a clean checkout without the fix."
intent: "Verdict: must-fix\n\nAfter the executor commits its work, the fixer adds the untracked symlink assets/current pointing to generated/output, which is intentionally absent until the build, and reports the finding fixed. The new path appears in the dirty snapshot, so settlement marks it fixed and the uncommitted-work gate discounts it as a pending repair. repairPathspecs follows the symlink with readFile, gets ABSENT and finds no index or HEAD entry. The repair commit skips the path, and the run completes with the link still untracked and absent from HEAD.\n\nEvidence: packages/hench/src/agent/analysis/review-repairs.ts:109"
acceptanceCriteria:
  - "Stage existing symlinks as Git entries even when their targets are absent. Distinguish symlinks from deleted paths in the repair snapshot."
touches:
  - "6eb227af-ffb2-4f39-8f62-d4afbad09a57"
priority: "high"
tags:
  - "ndx-adversarial-review"
  - "severity:high"
source: "ndx-adversarial-review"
---

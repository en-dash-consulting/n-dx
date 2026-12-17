---
id: "9b8d4d82-b440-4221-bf32-daf8e8aae36f"
type: "change"
title: "Fix the adversarial review findings on the hub adopted-pid guard (#1223)"
slug: "fix-the-adversarial-review-findings-on-9b8d4d"
shortTitle: "Hub adopted-pid guard review fixes"
intent: "Adversarial review of #1223 on 2026-12-17. The guard holds: nothing is signalled after close, never the hub's own pid, and a changed identity is left alone; 9 of the 13 new guard tests fail with the fix reverted (Windows). Two follow-ups."
acceptanceCriteria:
  - "Every task under this change is completed"
  - "packages/web hub tests pass"
touches:
  - "f95ede7e-3b79-4370-9c8b-0174c83ead4c"
priority: "high"
tags:
  - "ndx-adversarial-review"
  - "severity:high"
source: "ndx-adversarial-review"
---

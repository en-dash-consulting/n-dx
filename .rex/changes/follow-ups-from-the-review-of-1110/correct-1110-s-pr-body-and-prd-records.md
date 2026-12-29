---
id: "d35f655f-fa40-4a43-9284-59172bcf3301"
type: "task"
title: "Correct #1110's PR body and PRD records"
slug: "correct-1110-s-pr-body-and-prd-records"
description: "The PR body and commit messages say the gateway cap went 250→251 and back, but no commit touches architecture-policy.test.js or gateways.md and the cap is 251 throughout. The body's run/commit table names SHAs (0a0505fb9, 6b45708b4, 0d7acbfe2) that do not exist, with run ids rotated against the commit trailers. Task 171c2786's resolutionDetail still describes the superseded execFileSyncNoShell design, and the ACs of ed05500c / 8507899d say maxExports 250, which was never the value."
acceptanceCriteria:
  - "The PR body's cap claim, commit table and run ids match the branch"
  - "171c2786's resolutionDetail and the ed05500c / 8507899d criteria describe what was built"
priority: "low"
source: "ndx-adversarial-review"
---

---
id: "310de37c-18ed-4c79-b4b6-bee878059b80"
type: "change"
title: "Area scan hides look-alikes beyond the review limit"
slug: "area-scan-hides-look-alikes-beyond-the"
summary: "An area scan can give users more than ten review rows while silently dropping other look-alikes."
intent: "Should fix. Each proposal category has its own ten-row cap and only ordinary overflow increments more. Use a shared review limit and paging that keeps every candidate reachable without requiring the operator to save an earlier page."
acceptanceCriteria:
  - "A scan page contains at most ten candidates across both categories."
  - "Overflow includes look-alikes."
  - "Deferred proposals can be reviewed while leaving the product map unchanged, including in write mode."
touches:
  - "3f1ff1cf-7238-4bad-88ca-e1caf9360890"
priority: "medium"
discoveredFrom: {"item":"8fd69c84-eb33-4288-915c-07e679bd918d"}
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
source: "ndx-adversarial-review"
---

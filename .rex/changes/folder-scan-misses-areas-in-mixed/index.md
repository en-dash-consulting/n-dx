---
id: "0fd73cba-1e31-4a56-a88a-de0edd938594"
type: "change"
title: "Folder scan misses areas in mixed source layouts"
slug: "folder-scan-misses-areas-in-mixed"
summary: "Projects with code under both a single source subfolder and another top-level folder can get only a generic project proposal."
intent: "Should fix. With src/billing/invoice.ts and worker/queue.ts, both candidate folders are discarded. Merge eligible source children and top-level candidates before deciding whether to use the whole-project fallback."
acceptanceCriteria:
  - "A folder-only scan proposes Billing and Worker for the mixed-layout fixture."
  - "Existing workspace-package precedence and the single-part fallback are covered."
touches:
  - "3f1ff1cf-7238-4bad-88ca-e1caf9360890"
priority: "medium"
discoveredFrom: {"item":"8fd69c84-eb33-4288-915c-07e679bd918d"}
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
source: "ndx-adversarial-review"
---

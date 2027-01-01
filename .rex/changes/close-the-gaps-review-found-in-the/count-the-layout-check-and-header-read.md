---
id: "80467eae-a7ff-4184-8c61-31bdec3c362b"
type: "task"
title: "Count the layout check and header read in the PRD read limit"
slug: "count-the-layout-check-and-header-read"
summary: "A busy dashboard that loads the plan many times at once now stays within its promised limit on open files, so it cannot run out of them."
description: "`PRD_READ_CONCURRENCY` in `packages/rex/src/store/prd-model-reader.ts` promises at most 32 v2 tree reads in flight across every load in the process. `loadPrdModel` first calls `prdLayout` (a `readdir` of `product/`) and `readV2Header` (a read of `product/index.md`), and neither goes through `treeRead`. Found in review of PR 1277 and reproduced: 64 overlapping loads of the v2 fixture had 64 reads of `product/index.md` in flight at once, and 80 reads in total.\n\nRoute both through the same limiter, for every caller: `loadPrdModel`, the exported `prdLayout`, and `assertV2TreeWritable`. Take a slot once per file operation and never while holding another, because a step that waits for a second slot while keeping its first can deadlock when the limit is reached. `readLayer` already wraps its own `isDirectory` call, so do not wrap that one twice.\n\nThe v1 header read can use the limiter as well; the v1 tree parser is out of scope. Correct the comment on the constant if it still claims more than the code does.\n\nChange only the reader and its tests. The existing `@n-dx/rex` changeset for this change already describes the limit, so no new one is needed."
acceptanceCriteria:
  - "With at least twice PRD_READ_CONCURRENCY loadPrdModel calls running at once, the number of v2 tree reads and directory listings in flight never exceeds PRD_READ_CONCURRENCY"
  - "A test runs overlapping loads, measures the most reads in flight, and fails on the previous code"
  - "Overlapping loads all finish, and each returns the same model as a single load"
  - "No file operation takes more than one slot, and no slot is held while waiting for another"
  - "prdLayout and assertV2TreeWritable return and throw exactly what they did before"
priority: "high"
tags:
  - "rex"
  - "review-fix"
source: "ndx-capture"
---

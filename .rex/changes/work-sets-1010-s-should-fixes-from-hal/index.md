---
id: "2700057d-5391-48aa-b292-8211c9fe2d1c"
type: "change"
title: "Work sets: #1010's should-fixes from Hal's 2026-12-11 review"
slug: "work-sets-1010-s-should-fixes-from-hal"
intent: "Hal's 2026-12-11 review of #1010 found one should-fix and two gaps the must-fix pass left open: a live branch loses its work set once the default branch holds its rows, ndx work --plan-queue --format=json exits 0 on a blocked set, and MCP get_next_task does not report a blocked set as an error. Fix all three on feat/work-sets-record."
acceptanceCriteria:
  - "A live branch keeps its work set after merging a default branch that already holds its rows, and a branch cut again under a merged name still starts empty"
  - "A blocked work set is a failure on every surface: rex next, ndx work (run, loop, plan-queue text and JSON) and MCP get_next_task"
touches:
  - "7de075e7-b519-4f53-a17d-d0eea465530b"
priority: "high"
source: "ndx-adversarial-review"
---

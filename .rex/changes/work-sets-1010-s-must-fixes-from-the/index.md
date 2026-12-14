---
id: "cd3c07fd-6193-4936-8721-e22736d851c5"
type: "change"
title: "Work sets: #1010's must-fixes from the 2026-12-11 review"
slug: "work-sets-1010-s-must-fixes-from-the"
summary: "Two things must be fixed before the branch work sets PR can merge: a task marked blocked can make a branch's work look finished, and the release notes still describe the pre-1.0 freeze."
intent: "The 2026-12-11 adversarial review of #1010 (inline, packages/rex/src/core/work-set.ts:294) and Hal's re-check the same day each found one must-fix. Hal's other findings (should-fix: a live branch loses its set once main contains its rows; the --plan-queue JSON and MCP isError gaps; the lows) are deliberately not captured here."
acceptanceCriteria:
  - "Both tasks are completed and #1010's scoped rex and hench work-set suites and the root policy suites pass."
touches:
  - "7de075e7-b519-4f53-a17d-d0eea465530b"
priority: "high"
source: "ndx-adversarial-review"
---

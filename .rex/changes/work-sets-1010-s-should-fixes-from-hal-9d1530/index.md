---
id: "9d15303d-2398-49ca-880b-4197d3688099"
type: "change"
title: "Work sets: #1010's should-fixes from Hal's 2026-12-16 review"
slug: "work-sets-1010-s-should-fixes-from-hal-9d1530"
shortTitle: "#1010 should-fixes from 2026-12-16 review"
summary: "Two review findings on the branch work-set feature: a warning about earlier tasks can disappear for good after a brief status change, and the docs promise that unattended runs stay inside the branch's tasks when a queued task can still jump ahead."
intent: "Hal's 2026-12-16 review of #1010 (on eb005b616) left two should-fix threads: work-set.ts:421 (the recovery warning lost across a temporary status change) and docs/guide/commands.md:227 (the run queue exception). Fix both on feat/work-sets-record. Ryan approved on 2026-12-17."
acceptanceCriteria:
  - "Both review threads' scenarios are fixed and covered by tests or docs as each task states"
  - "No test is skipped, weakened or deleted, and no timeout is raised"
  - "No new gateway export; the hench → rex ceiling stays 70"
touches:
  - "7de075e7-b519-4f53-a17d-d0eea465530b"
priority: "high"
tags:
  - "rex"
  - "hench"
  - "work-sets"
source: "pr-review"
---

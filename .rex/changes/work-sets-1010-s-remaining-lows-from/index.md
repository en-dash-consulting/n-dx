---
id: "4e43773a-0b7c-4d13-9dc4-023580ac7585"
type: "change"
title: "Work sets: #1010's remaining lows from Hal's 2026-12-11 review"
slug: "work-sets-1010-s-remaining-lows-from"
shortTitle: "#1010 remaining lows from 2026-12-11 review"
summary: "Two loose ends from the review of branch work sets: rex's git lookups can hang with no time limit, and merging two changes can silently drop the branch one of them was assigned to."
intent: "Hal's 2026-12-11 review of #1010 listed two points that the 2026-12-15 reply did not answer: the git spawns behind work-set selection have no timeout (they also run on the MCP server's event loop), and nobody checked whether restructuring keeps a task's delivery branch. Reading merge.ts shows mergeChanges carries touches, placement and aliases onto the target but not delivery, so an absorbed change's branch is lost for the tasks that inherited it. Ryan decided on 2026-12-17 to fix both on feat/work-sets-record rather than open another PR."
acceptanceCriteria:
  - "Both tasks' scenarios are fixed and covered by tests"
  - "No test is skipped, weakened or deleted, and no test timeout is raised"
  - "No new gateway export; the hench → rex ceiling stays 70"
touches:
  - "7de075e7-b519-4f53-a17d-d0eea465530b"
priority: "medium"
discoveredFrom: {"item":"9d15303d-2398-49ca-880b-4197d3688099"}
tags:
  - "rex"
  - "work-sets"
source: "pr-review"
---

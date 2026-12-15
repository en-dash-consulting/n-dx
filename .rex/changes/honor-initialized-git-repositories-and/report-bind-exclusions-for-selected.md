---
id: "9cc4bf48-336f-410a-a82d-204207108639"
type: "task"
title: "Report bind exclusions for selected validation suites"
slug: "report-bind-exclusions-for-selected"
shortTitle: "Report missing validation coverage"
summary: "Keep unrelated tests running and identify the required checks blocked by unavailable local sockets."
description: "Address #1186 comment 4922692122. Narrow the web server exclusions, report the affected profile and patterns in a stable marker and fail required validation when selected checks would be excluded."
acceptanceCriteria:
  - "Exercise blocked and working binds, inherited restrictions and narrow file selectors."
  - "Standalone runs can report exclusions while mandatory validation cannot succeed with them."
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "validation"
source: "ndx-capture"
blockedBy:
  - "57a77175-6fc8-4adb-8c74-a57aec324a69"
---

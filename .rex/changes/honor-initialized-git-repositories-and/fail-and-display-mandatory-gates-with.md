---
id: "2831f495-fd8f-4a70-a2cd-e08dee474675"
type: "task"
title: "Fail and display mandatory gates with excluded tests"
slug: "fail-and-display-mandatory-gates-with"
shortTitle: "Block completion on excluded tests"
summary: "Keep tasks open when validation omits required tests, even when the command reports success."
description: "Address #1187 comment 4922692332. Save the exclusion marker independently of exit status and show it in live and saved results."
acceptanceCriteria:
  - "A zero exit with exclusions fails the gate, survives serialization and identifies excluded checks in the displayed result."
  - "Retry cannot mask lost coverage. Verify that Rex completion stays blocked and unaffected gates retain their verdict."
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "validation"
source: "ndx-capture"
blockedBy:
  - "9cc4bf48-336f-410a-a82d-204207108639"
---

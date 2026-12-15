---
id: "9a975dd0-2b91-44fd-91de-d2f0c31695df"
type: "change"
title: "Honor initialized Git repositories and required validation coverage"
slug: "honor-initialized-git-repositories-and"
shortTitle: "Close validation review gaps"
summary: "Validation works after project setup and cannot approve work when required tests were excluded."
intent: "Address peer review on #1185, #1186 and #1187 in order. Keep the existing sandbox boundaries and make missing required coverage a blocking result."
acceptanceCriteria:
  - "Confined validation reads initialized linked worktrees safely and reports any required coverage loss as failure."
touches:
  - "1bb0333a-d834-4e68-81d6-d728c2f8fcef"
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "validation"
source: "ndx-capture"
---

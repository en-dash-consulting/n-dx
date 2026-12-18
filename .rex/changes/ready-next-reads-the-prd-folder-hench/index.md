---
id: "61058a8b-b17b-49cc-846d-dc87725f36a7"
type: "change"
title: "Ready next reads the PRD folder hench plans from, and tells a missing PRD apart from a v1 one"
slug: "ready-next-reads-the-prd-folder-hench"
shortTitle: "Ready next checks the right PRD folder"
summary: "Live's Ready next can hide a working plan when the project keeps its PRD in a custom folder, and it tells projects with no PRD to migrate one. It should look where the planner looks, and suggest setting up a PRD when there is none."
intent: "Review of #1235 (discussion_r4982126466, must fix; discussion_r4982126480, should fix) on the v1 early return that task e53c4b23 added to `readQueuePlan`. Both were checked against the code and are valid. Rules: never skip, weaken or delete a test; never raise a timeout; web never imports hench."
acceptanceCriteria:
  - "With hench's rexDir pointing at a v2 PRD outside the layout's rex folder, Ready next and the Sidecar run-plan card show the planner's plan"
  - "With no PRD, Ready next and the run-plan card give init guidance, not migrate guidance"
  - "navigation.spec.ts still passes 55/55 with its v1 fixture"
touches:
  - "ba50eaa7-5f31-4a8d-9e16-6c452882022e"
priority: "high"
discoveredFrom: {"item":"e53c4b23-13c2-4b0c-92c3-a971ae5e9cfb"}
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "web"
  - "live"
  - "ready-next"
  - "review-fix"
source: "review of #1235, 2026-12-18"
---

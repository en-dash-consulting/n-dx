---
id: "ad4fdb65-1b63-4b2a-8a7c-1065758f78d3"
type: "task"
title: "Say when a build is ready or needs somebody"
slug: "say-when-a-build-is-ready-or-needs"
summary: "A finished build calls you back, even when the window is closed."
description: "In `packages/desktop`, only while the new look is on: compare successive monitor snapshots (`src/shared/monitor-model.ts`, `attentionRows`) with a pure function, and raise one native notification when a build becomes ready to try, fails or stalls, or an AI is signed out. Pressing it brings the window forward on that request's result or build page. None for the page that is in front. The dock badge is the number of things waiting and clears at zero. A View menu item turns notifications off. Ask for permission when the first build starts, not at launch. What is already waiting when the app starts raises nothing, only the badge."
acceptanceCriteria:
  - "Ready, failed, stalled and signed out raise exactly one notification each, and none again after a restart"
  - "Pressing one opens that request's page in the new look"
  - "The badge equals the number waiting and clears at zero"
  - "Nothing is raised for the page in front, or while the new look is off"
  - "The comparison is a pure function with a test for each case"
priority: "medium"
source: "ndx-capture"
blockedBy:
  - "1d3c839f-6791-4e94-a9ee-45ce8e15277b"
---

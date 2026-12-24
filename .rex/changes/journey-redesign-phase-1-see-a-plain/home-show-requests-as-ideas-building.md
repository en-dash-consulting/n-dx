---
id: "b7dcb3f6-1ba8-43e5-80e4-3d5bfe4ebc50"
type: "task"
title: "Home: show requests as Ideas, Building and Done from real project data"
slug: "home-show-requests-as-ideas-building"
shortTitle: "Home: requests as Ideas, Building and Done from real data"
summary: "The home screen's three lists, filled from the real project: ideas waiting for a decision, work in progress, and finished work."
description: "Build the Home page behind the journey flag. Three columns, read-only:\n- Ideas: v2 changes that are open and have no run in progress, Inbox included.\n- Building: changes with an active run, each showing its current step count and which AI is doing the work. One row per build; several can run at once.\n- Done: closed changes, newest first, two shown and the rest behind \"Show more\".\n\nUse the data the dashboard already loads for the Inbox, open changes and active runs; add no server endpoint unless one is genuinely missing, and say so in the PR if it is. Titles use the change's plain-language summary or short title where present.\n\nThe ask box is shown but disabled in this phase, with a line saying requests arrive in the next phase. Show cost in money, never tokens. Empty states are one sentence each."
acceptanceCriteria:
  - "On a project with open, in-progress and closed changes, each appears in the right list"
  - "A change with an active run appears under Building with its step position and the AI's name"
  - "Several simultaneous builds each get their own row"
  - "No control on the page writes to the PRD or starts a run"
  - "Unit tests cover the mapping from PRD and run state to the three lists"
priority: "high"
tags:
  - "journey-redesign"
  - "web"
blockedBy:
  - "b984f2d1-eba9-4cff-869d-0e51bb188bc1"
---

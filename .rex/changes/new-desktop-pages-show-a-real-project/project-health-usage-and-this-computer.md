---
id: "02f425fb-8b6f-4b4d-9fa9-12b3b8f7a10c"
type: "task"
title: "Project health, Usage and This computer"
slug: "project-health-usage-and-this-computer"
summary: "What is worth fixing, how much of the plan is used, and what n-dx has running, from real numbers only."
description: "Bring over Project health (`pages-care.tsx`, `code-map.tsx`), Usage (`usage.tsx`) and This computer (`pages-care.tsx`, `rows.tsx`), from the store.\n\nHealth: the map of code groups must stay readable with 40 groups, colored by findings, with the list beside it; each finding says why it matters and what to do, with Fix it and It's fine drawn only when their acts are in `can`. The release checklist folds away what is in place. Usage: the week's plan as one bar by project, when it resets, and the weekly limit only when `limit-week` is in `can`; where shares are not known the page says so and shows what is known. This computer reads only: programs, memory, ports and copies on disk, grouped by what started them, with leftovers explained and no button that stops or deletes anything."
acceptanceCriteria:
  - "Each page draws from recorded answers and from an answer with that group missing"
  - "The code map with 40 groups has no overlapping names at 1360 px"
  - "No page shows a dollar amount"
  - "This computer has no control that stops a program or deletes a file"
  - "A test covers each page with and without its records"
priority: "medium"
source: "ndx-capture"
blockedBy:
  - "15c9289f-0a9b-4919-a538-4ac14d730977"
---

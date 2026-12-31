---
id: "9e331c61-7158-41d7-89b5-e6709a5229d7"
type: "task"
title: "Add usage, code health and this computer"
slug: "add-usage-code-health-and-this-computer"
summary: "The usage, health and computer pages get real numbers, and say so when a number cannot be known."
description: "Extend the state answer.\n\n- `assistant` and `use`: which AIs are connected, signed out or at their limit, when the plan's week resets, and the share of the week's plan used, by project, from what the server already knows about vendors and usage. A share is sent only when the plan's own figures are recorded; never derive it from dollars or token prices, and never guess. Without one, send the assistant with no share and a gap.\n- `code`, `finding`, `check`: groups of files (zones, with a plain name and one sentence), what relies on what, findings worth fixing (serious / worth a look, with why and what to do), and the release checklist (sourcevision's readiness). Leave out groups that are only tests. At most 40 groups.\n- `running` and `leftover`: what n-dx started on this computer, its memory and ports, and copies of the project on disk by whether they can go, from the process, port and worktree data the server already serves. Read only. `leftover` rows have no act.\n\nEach group is read separately with its own time limit, so a slow or failing one becomes a gap and the rest still answers."
acceptanceCriteria:
  - "With recorded plan figures, each project's share of the week is sent; without them no share is sent and a gap says so"
  - "No dollar amount appears anywhere in the answer"
  - "A project with no analysis answers with a gap for code and still sends everything else"
  - "A reader that throws or takes longer than its limit becomes a gap, and the answer is still 200"
  - "Unit tests cover each composer with recorded data and with nothing recorded"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "dedcc14e-1397-437f-bf02-6783927efe37"
---

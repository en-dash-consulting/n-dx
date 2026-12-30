---
id: "6950795e-0030-499d-89c1-95dd980eb7da"
type: "change"
title: "Close the four adopted-server gaps found in the review of #1232"
slug: "close-the-four-adopted-server-gaps"
shortTitle: "Adopted-server lifecycle gaps"
summary: "After a hub restart, the hub could stop the wrong process, lose track of a server that is still running, or keep sending people to an outdated one. This closes those four gaps."
intent: "Review of pull request 1232 on 2026-12-18. The follow-up to the adopted-pid guard (change 9b8d4d82) left four gaps in how the hub handles a project server it adopted rather than spawned. Work the tasks in order: the last two depend on the first one's result."
acceptanceCriteria:
  - "Every task under this change is completed"
  - "The web suite passes with no test skipped or weakened"
touches:
  - "f95ede7e-3b79-4370-9c8b-0174c83ead4c"
priority: "critical"
discoveredFrom: {"item":"9b8d4d82-b440-4221-bf32-daf8e8aae36f"}
tags:
  - "pr-review"
source: "pr-review"
---

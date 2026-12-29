---
id: "6de37419-5caf-45ba-89f0-965fc89d82b4"
type: "change"
title: "Finish withholding a server that is waiting to be replaced"
slug: "finish-withholding-a-server-that-is"
shortTitle: "Withheld server follow-up"
summary: "While an old dashboard server waits to be replaced, its paused work is no longer lost or able to block an update, and the hub really does keep trying to replace it."
intent: "Two gaps found while checking a0f16e45e, the fix for task 1c661f1b in change 6950795e. Both only occur while a project's server is withheld (ProjectRecord.pendingReplacement)."
acceptanceCriteria:
  - "Every task under this change is completed"
  - "The web suite passes with no test skipped or weakened"
touches:
  - "f95ede7e-3b79-4370-9c8b-0174c83ead4c"
priority: "critical"
discoveredFrom: {"item":"6950795e-0030-499d-89c1-95dd980eb7da"}
tags:
  - "pr-review"
source: "pr-review"
---

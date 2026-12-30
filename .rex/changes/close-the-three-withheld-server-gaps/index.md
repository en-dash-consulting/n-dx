---
id: "cbfc4693-0368-4a37-9f22-c84c34266e63"
type: "change"
title: "Close the three withheld-server gaps found in the re-review of #1232"
slug: "close-the-three-withheld-server-gaps"
shortTitle: "Withheld server re-review gaps"
summary: "A dashboard server the hub is waiting to replace is no longer mistaken for another project's, left running beside its replacement, or stuck after one failed stop."
intent: "Three gaps found in the re-review of #1232 at 925d9acfe (review 6419718500), in packages/web/src/hub. Two concern a registry record that never passed attach; the third a previously identified server after one identity read fails."
acceptanceCriteria:
  - "Every task under this change is completed"
  - "The web hub tests pass with no test skipped or weakened"
touches:
  - "f95ede7e-3b79-4370-9c8b-0174c83ead4c"
priority: "critical"
source: "pr-review"
---

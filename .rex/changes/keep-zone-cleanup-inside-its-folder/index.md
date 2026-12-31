---
id: "ef3cf1bc-1717-4298-8466-22b1da19fa7f"
type: "change"
title: "Keep zone cleanup inside its folder and judge mixed zones by file"
slug: "keep-zone-cleanup-inside-its-folder"
shortTitle: "Safe zone cleanup, mixed zones judged"
summary: "Review found that cleaning up old analysis folders could delete files somewhere else when a folder is a link, and that one architecture check misses code grouped with another package. This closes both."
intent: "Second review of PR 1263 (2026-12-31). Both points were reproduced on daf1156f9: a linked nested `zones` folder led the cleanup to delete an unrelated directory, and a planted hench to rex import from a mixed zone was not reported."
acceptanceCriteria:
  - "Analysis never deletes or writes through a linked folder under its zones output"
  - "An import between hench, rex and sourcevision is reported whatever package its zone's first file belongs to"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
discoveredFrom: {"item":"a1750d4d-484e-44b9-b18d-5d85164f1756"}
tags:
  - "trust-in-ci"
source: "ndx-capture"
---

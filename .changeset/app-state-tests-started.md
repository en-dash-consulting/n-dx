---
"@n-dx/hench": patch
"@n-dx/web": patch
---

A run now records when its full test suite starts, not only when it ends, so the dashboard's live run shows "Running the full test suite" while the tests go.

`GET /api/app/state` says a build is testing from that moment. A build that ends in the middle of its tests is not shown as having got that far.

---
"@n-dx/web": patch
---

The Work page's Ready to run list keeps every task after `Show all` when an older first-page refresh answers late.

Each load is numbered, and a reply from an earlier load is dropped. Before, a run-frame refresh sent while the list was collapsed could land after the full list and cut it back to 50 rows until the next load.

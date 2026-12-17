---
"@n-dx/hench": patch
---

Test-only: the hench suite now fails, by name, any test file that leaves a run's events file or run log open, instead of failing an unrelated test at random on Node 26.

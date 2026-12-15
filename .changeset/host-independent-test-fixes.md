---
"@n-dx/web": patch
---

Test-only: the hub's admission gate takes an injectable `totalMemory` beside `freeMemory`, so its memory pressure no longer depends on the machine running the tests.

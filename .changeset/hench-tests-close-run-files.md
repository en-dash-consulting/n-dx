---
"@n-dx/hench": patch
---

Test-only: five hench agent tests now end the runs they start, so the suite no longer fails at random on Node 26 with a FileHandle garbage-collection error.

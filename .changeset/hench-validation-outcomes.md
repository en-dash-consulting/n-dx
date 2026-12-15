---
"@n-dx/hench": patch
---

`ndx work` and `hench show` now show how Hench chose the test command, how long it waited and ran, and why a check failed.

New run records keep the command source, exit result and a short failure reason when available. A test that could not start stays distinct from a failing suite.

If the launcher reports excluded required tests, the gate fails even when the command exits successfully. The run lists the affected files and the reason. A partial retry cannot turn the omission into a pass.

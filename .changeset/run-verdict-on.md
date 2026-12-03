---
"@n-dx/web": patch
---

A task's detail panel now shows the run verdict banner by default when its latest run did not complete (`hench.runVerdict`).

The verdict is read from the run record with no model call. Store `false` for `features.hench.runVerdict` in `.n-dx.json`, or switch it off in Settings › Project, to hide it.

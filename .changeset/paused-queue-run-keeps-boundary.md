---
"@n-dx/web": patch
---

A queue run (the Run button on the run queue) paused for an update now resumes confined to the queue, and never picks unrelated tasks.

The hub keeps `queueOnly` on the paused run, in its queue and across its own restart, and the project server resumes it with `--queue-only`, also as a single run when one task is left. A queue run that waited in the hub's queue for room keeps the same boundary when its turn comes.

---
"@n-dx/hench": patch
---

`ndx work` records oversized local-model briefs as failed runs and leaves their tasks ready to retry, instead of leaving them running.

Failures during local-run setup now stop the heartbeat, remove the SIGINT handler, and finalize the run log and events before returning.

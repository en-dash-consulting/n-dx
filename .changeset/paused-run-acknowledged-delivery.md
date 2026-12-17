---
"@n-dx/web": patch
---

A run paused for an update is no longer lost when the hub misses the project server's answer; the hub queues it exactly once and waits for it before updating.

The project server offers each paused run under a stable id until the hub acknowledges queuing it (`POST /api/hench/execute/held/ack`, hub only). Until then the run counts as paused work in the hub's live work, so the hub does not read quiet.

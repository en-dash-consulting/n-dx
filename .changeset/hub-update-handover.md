---
"@n-dx/core": patch
"@n-dx/web": patch
---

`ndx hub stop --for-update --holder=<name>` and `ndx hub start` restart the hub for an update without losing signed-in tabs, the queue, or loops paused between tasks.

`stop --for-update` stops the hub only while `<name>` holds new runs (`POST /api/hub/hold`) and nothing is running; otherwise it exits with code 75 and changes nothing. The hub makes the same check itself as it writes its hand-over, and from then on forwards no execute, command or MCP request, so nothing can start between the check and the stop. If the hub is not stopped after all, it returns to normal when the hold ends.

The hand-over (`<ndx home>/hub-sessions.handover.json`, owner-only, deleted on read, accepted only for the same home, port and token) now carries the queue in order, its dropped entries, loops paused for the hold, and paused epic-by-epic runs. One written for an update is valid for 30 minutes instead of two. `ndx hub start` starts the hub when none runs; the new hub gives each project server back its paused runs once it is healthy, runs the queue in order, and lists an entry whose project did not come back as dropped with the reason. A plain `ndx hub stop` still discards the hand-over.

`GET /api/hub/live-work` now also reports `holder`, `pausedRuns` (loops paused for the hold not yet in the hub's queue) and `forwarding`, and is not quiet while either count is above zero.

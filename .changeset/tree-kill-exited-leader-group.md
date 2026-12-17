---
"@n-dx/llm-client": patch
---

A timed-out or aborted command whose shell had already exited, leaving a background process holding its output, is now stopped. Before, the kill reported success and the background process kept running. That process is now signalled, and the kill is reported as unconfirmed, because anything it started in a process group of its own can no longer be found. `terminateProcessTree` takes a new `spawnedAsGroupLeader` option, and its result carries `leaderExited`.

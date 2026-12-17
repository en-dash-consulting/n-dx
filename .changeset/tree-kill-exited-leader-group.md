---
"@n-dx/llm-client": patch
---

A timed-out or aborted command whose shell had already exited, leaving a background process holding its output, is now stopped, or reported when it cannot be. Before, the kill reported success and the background process kept running. When that process is still in the shell's process group it is now signalled, and the kill is reported as unconfirmed, because anything it started in a process group of its own can no longer be found. When it left the group (started `detached`), it cannot be found at all: nothing is signalled, and the kill is reported as unconfirmed with a warning that says so. `terminateProcessTree` takes a new `spawnedAsGroupLeader` option, and its result carries `leaderExited` or `outputHeldOutsideGroup`.

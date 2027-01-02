---
"@n-dx/core": patch
"@n-dx/llm-client": patch
"@n-dx/web": patch
---

On macOS and Linux, a dashboard server or its `sv analyze` run now shuts down cleanly when its starter is killed, instead of crashing the next time it prints.

The starter held the reading ends of the process's stdout and stderr, so after it died a write failed with `EPIPE` and the process exited with code 1. A process that watches its starter now ignores `EPIPE` on its own two streams. The server finishes its graceful shutdown. A running analysis stops its child processes, records that it was stopped and exits with code 143. On Windows the server and the analysis are force-stopped along with their child processes, so neither shutdown runs there.

The agent process (`hench`) under `ndx work` is not covered. `ndx` itself watches the dashboard and ignores `EPIPE`, but `hench` writes to the same broken pipes through inherited output and can still crash before it records the run as cancelled.

Any other output error still surfaces as before, and a process that watches nothing is unchanged.

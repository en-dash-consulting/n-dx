---
"@n-dx/core": patch
"@n-dx/llm-client": patch
"@n-dx/web": patch
---

A dashboard server, or an `ndx work` or `sv analyze` run it started, now finishes its graceful shutdown when its starter is killed, instead of crashing on its first shutdown message.

The starter held the reading ends of the process's stdout and stderr, so after it died every write failed with `EPIPE` and the process exited with code 1. A process that watches its starter now ignores `EPIPE` on those two streams. Any other output error still surfaces as before, and a process that watches nothing is unchanged.

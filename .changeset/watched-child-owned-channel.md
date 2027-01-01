---
"@n-dx/core": patch
"@n-dx/llm-client": patch
"@n-dx/web": patch
---

A dashboard server, or an `ndx work` or `sv analyze` run a dashboard started, now stops when its starter dies while it is still loading, instead of sometimes running forever.

A dead starter's process id can still answer: on macOS and Linux until its own parent collects it, and on Windows once another process reuses the id. The child took that as a sign the id was inherited from elsewhere and stopped watching. A starter that gives the child an IPC channel now marks it as its own in `NDX_PARENT_CHANNEL`, and the child treats that channel's close as the starter's death whatever the id says. Servers started by hand, by `ndx start` or by the hub are unaffected.

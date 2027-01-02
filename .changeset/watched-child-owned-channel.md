---
"@n-dx/core": patch
"@n-dx/llm-client": patch
"@n-dx/web": patch
---

An `ndx work` or `sv analyze` run started by the dashboard now stops if the dashboard dies while the run is still loading, instead of sometimes running forever.

A dead starter's process id can still answer: on macOS and Linux until its own parent collects it, and on Windows once another process reuses the id. The child took that as a sign the id was inherited from elsewhere and stopped watching. n-dx's own Node launchers, which give the child an IPC channel, now also mark it as theirs by setting `NDX_PARENT_CHANNEL` to the same pid as `NDX_PARENT_PID`. A marked child, a dashboard server included, treats that channel's close as the starter's death whatever the id says. Without the mark, a child whose starter died during loading keeps running if the id still answers. Servers started by hand, by `ndx start` or by the hub are unaffected.

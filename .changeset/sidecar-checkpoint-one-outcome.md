---
"@n-dx/web": patch
---

A Sidecar turn (experimental, off by default; enable with `web.sidecar`) stopped during its context checkpoint now reports one outcome: a Stop reads as interrupted, and the MCP guard shows its reason once.

Previously the drawer added a red "Checkpoint failed" line on top, and a Stop read as a failure. The answer and its spend are kept as before, the next turn still starts from a fresh context, and it does not repeat the notes the answered prompt already carried.

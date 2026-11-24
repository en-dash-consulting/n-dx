---
"@n-dx/web": patch
---

The Sidecar drawer (experimental, off by default; enable with `web.sidecar`) pairs each tool result with a call from its own turn, so an interrupted turn's call no longer takes a later turn's result.

Codex numbers its items afresh in each turn, so a later call reusing `item_1` showed "No result yet" while the earlier, unanswered call showed its output. A new turn now closes the previous turn's unanswered calls for pairing.

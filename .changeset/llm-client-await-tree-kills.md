---
"@n-dx/llm-client": patch
---

Internal: a session turn whose fork reports its parent's id, and a command stopped for passing `maxBuffer`, now return only after their process-tree kill has finished.

Before, both started the kill and returned when the CLI closed, so the kill could keep reading the process table after the caller moved on. The results are unchanged, except that a `maxBuffer` stop now carries `treeKill` like a timeout or abort stop. A timeout or abort that lands during that kill waits on it instead of starting a second one.

---
"@n-dx/llm-client": patch
"@n-dx/hench": patch
---

Internal: `terminateProcessTree` and `terminateOwnTree` now resolve a `TreeKillResult` saying whether the process table was read.

A refused, failed, timed-out or empty `ps` used to read as "no children". The result now reports the table as unread and names the failed lookup. The kill still signals the process group and the direct child. `TreeKillResult` and `FailedProcessLookup` are exported from `@n-dx/llm-client`.

---
"@n-dx/rex": patch
---

MCP `get_next_task` now sets `isError: true` when the branch's work set is blocked: open tasks exist but none can be picked. The `blocked` field and `message` are unchanged, matching `rex next`, which exits 1 on the same state. A finished work set and a call with nothing actionable and no work set stay non-error.

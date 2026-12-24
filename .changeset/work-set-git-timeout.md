---
"@n-dx/rex": patch
---

`rex next`, MCP `get_next_task`, `rex branch` and `ndx work` no longer hang when git hangs while reading the branch's work set.

Each git call rex makes to read the current branch, its fork point and its work-set records is killed after 10 seconds. A killed call gets the same fallback as a failed one: no work set, no recorded fork point, or an unreadable tree.

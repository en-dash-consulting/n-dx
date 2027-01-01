---
"@n-dx/rex": patch
"@n-dx/hench": patch
"@n-dx/core": patch
---

Branch work sets are additive under the 1.0.0 freeze: selection changes only on a branch with assignments, and `--any` (`any: true` over MCP) opts out.

The additions are the rex MCP tool `assign_to_branch`, the `any` argument on `get_next_task`, the CLI commands `rex branch add|remove|show` and the optional v2 `state.yaml` field `delivery: { branch }`, which on a change also covers its open tasks that carry none. Existing trees load unchanged and no existing tool name, argument or result field changes.

`get_next_task`, `rex next` and `ndx work` pick only from the current branch's work set when it has one. Selection is unchanged on the default branch, on a detached HEAD and on a branch with no assignments. An explicit `--task` bypasses the set.

Results gain fields only when a set applies: `get_next_task` and `rex next --format=json` add `workSetBranch`, `earlierUse` (rows that already named the branch where it was cut, so they belong to an earlier branch of that name) and, when the set has open tasks and none can be picked, `blocked` with each task's `reasons`; `rex next` then exits 1. `assign_to_branch` and `rex branch add --format=json` add `warnings`, `rex branch show --format=json` adds `cannotPick`, and both refuse a change awaiting placement in the Inbox. `delivery` is kept after a merge as provenance.

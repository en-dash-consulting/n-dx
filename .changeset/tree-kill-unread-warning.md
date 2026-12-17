---
"@n-dx/llm-client": patch
"@n-dx/hench": patch
---

`ndx work` now warns when stopping a test gate or the agent could not read the process table, naming the refused command (for example `ps`), since child processes may still be running.

The test gate's timeout message keeps its wording and adds the warning on a new line. An interrupt, timeout, turn-cap, plan-mode or livelock stop of the vendor CLI prints it through hench's output. A table read with process state prints nothing. `exec` results carry the tree kill's result as an optional `treeKill` field after a timeout or abort kill, and `describeIncompleteTreeKill` is exported from `@n-dx/llm-client`.

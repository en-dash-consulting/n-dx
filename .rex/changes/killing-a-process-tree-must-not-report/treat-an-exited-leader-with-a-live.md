---
id: "d195d2c5-1e45-444d-86e9-f3470bf8f537"
type: "task"
title: "Treat an exited leader with a live process group as unverified, and stop the group"
slug: "treat-an-exited-leader-with-a-live"
shortTitle: "Exited leader with live group: stop it, report unverified"
summary: "If the command n-dx started has already exited but processes it left behind are still running, stopping it now stops them too and says it could not confirm everything stopped."
description: "Review finding on en-dash-consulting/n-dx#1209 (Codex, \"Should fix\"), at `packages/llm-client/src/process-tree.ts` around line 1084.\n\n`terminateProcessTree` (and `terminatePosixTree`) return `notNeeded()` (`complete: true`) as soon as `isChildRunning(child)` is false. A shell can exit while a background worker still holds its stdout. `exec` waits for `close`, so its timeout can reach this branch after the shell's `exit`. The reviewer reproduced it with a worker still in the original group: it wrote to the pipe after the call returned `complete: true`, and no cleanup was attempted.\n\nChange (POSIX):\n- When the direct child has exited but it was spawned as a group leader (its pid is the pgid), probe the group with signal 0. Per the existing PID-reuse note in this file, a pgid stays allocated while the group has members, so signalling `-pid` cannot reach an unrelated process while the probe succeeds.\n- If the group has members, signal it SIGTERM, wait (bounded), then SIGKILL if needed, as the group path already does.\n- The result must not claim `complete`. Descendants that left the group can no longer be found, because their parent links to the exited leader are gone. Report this distinctly, for example with a new `leaderExited: true` flag or a table state the type documents, and make `describeIncompleteTreeKill` word it, e.g. \"the command had already exited while processes it started were still running; they were signalled, but any that left its process group could not be found\".\n- If the group has no members and the child exited, nothing is running in the group. Keep `notNeeded()` there.\n- Windows: no group to probe. Leave the Windows branch to its own task.\n- `exec`: make sure its timeout and abort path reach `terminateProcessTree` in this state (a child that emitted `exit` but not `close`) and carry the result as it does today.\n\nTests: an integration test (POSIX, real processes) where the shell exits before the timeout while a background worker in the same group inherits stdout. `exec` with a short timeout must kill the worker (it stops writing, `kill(pid, 0)` throws) and carry a `treeKill` result that is not `complete`. Add unit tests for the new wording. Existing tests keep passing unchanged."
acceptanceCriteria:
  - "When the direct child has exited but its process group still has members, the tree kill signals the group and the result does not report complete"
  - "exec's timeout in that state kills a background worker that still holds stdout; an integration test where the shell exits before the timeout proves it"
  - "describeIncompleteTreeKill words the exited-leader case distinctly; a child that exited with an empty group still reports not-needed"
  - "Existing process-tree and exec tests pass unchanged"
priority: "medium"
tags:
  - "llm-client"
  - "process-lifecycle"
  - "review-finding"
blockedBy:
  - "4716bd0f-bf55-4fb5-bb14-3978d92ba8a0"
---

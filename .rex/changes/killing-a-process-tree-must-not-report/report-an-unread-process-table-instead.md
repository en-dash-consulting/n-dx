---
id: "421bb39e-7999-438d-9832-ce42969670a2"
type: "task"
title: "Report an unread process table instead of treating it as no children"
slug: "report-an-unread-process-table-instead"
shortTitle: "Report an unread process table"
summary: "When n-dx cannot read the list of running processes while stopping a command, it now says so instead of quietly assuming the command had no child processes."
description: "In `packages/llm-client/src/process-tree.ts`, `captureStdout()` returns \"\" on any failure and `readProcessTable()` turns that into an empty table, so a refused `ps` reads as \"no children\" and the kill reports success while a child in its own process group survives.\n\nChange:\n- `captureStdout` reports failure separately from empty output: spawn error, refused exec (EPERM/EACCES), non-zero exit and timeout are all failures. Empty is not success.\n- `readProcessTable` returns whether the table was read, which command produced it, whether it carries process state, and the commands that failed. A table that does not contain this process's own pid (or the root pid being killed, while it is alive) counts as unread.\n- `terminateProcessTree` and `terminateOwnTree` resolve a result object instead of `void` (additive: callers that ignore it keep working). It says whether the table was read, its source, whether state was known, and which lookup commands failed. It never claims every process was confirmed stopped when the table was unread, or when it came from a source without state.\n- With every lookup refused, the kill still signals the process group (and the direct child), exactly as today, and reports the table as unread.\n- Export the result type from `public.ts` beside `terminateProcessTree`.\n\nOut of scope here: the fallback lookups (next task), and warnings in callers (task after). Do not change any sandbox profile. Do not change what `packages/hench/tests/integration/test-gate-kill-tree.test.ts` asserts.\n\nTests: unit tests in `packages/llm-client/tests/unit/process-tree.test.ts` with an injected `spawnImpl` that refuses `ps` (error event, and non-zero exit), and one that returns empty output, pinning that the result reports the table unread and that the group is still signalled. Existing process-tree tests keep passing unchanged."
acceptanceCriteria:
  - "When the process table cannot be read (spawn error, refused exec, non-zero exit, timeout, or output lacking our own pid), the tree kill's result says the table was unread and names the failed command, and does not report that every process was stopped"
  - "With every lookup refused, the kill still signals the process group and the direct child, and reports the table as unread; a unit test pins it"
  - "terminateProcessTree and terminateOwnTree resolve a result object; existing callers compile and behave as before"
  - "The result type is exported from @n-dx/llm-client's public surface"
  - "Existing process-tree tests pass unchanged"
priority: "medium"
tags:
  - "llm-client"
  - "process-lifecycle"
  - "sandbox"
---

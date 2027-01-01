---
id: "8cfcec79-21f8-48f0-8ac8-a436abbee721"
type: "task"
title: "A stale NDX_PARENT_PID never stops a server whose real starter is alive"
slug: "a-stale-ndx-parent-pid-never-stops-a"
shortTitle: "Stale parent pid vs live starter"
summary: "A dashboard server can stop itself at startup if it inherits the id of some unrelated, already-finished process, even though the program that really started it is still running. This keeps the server running in that case, while still stopping one whose starter really did die during startup."
description: "Review finding on #1244 (packages/web/src/cli/index.ts:76, via packages/llm-client/src/parent-watch.ts). When NDX_PARENT_PID does not name this process's real parent, watchParentProcess treats \"a channel, open or already closed, and a dead pid\" as the parent gone and calls terminateOwnTree() at once. A server forked by a Node launcher that passes along a stale inherited NDX_PARENT_PID therefore dies at startup although its launcher is alive with the IPC channel open. The foreign-pid integration case uses the live test worker's pid, so it never reaches this branch.\n\nDESIGN (approved direction). An IPC channel always leads to the process that really spawned this one. An open, connected channel is therefore proof the real starter is alive: a mismatched pid with an open channel is a stale value, and the process is left running (it may then watch the channel, but it must not stop on the stale pid). The early-death fallback stays for the case it exists for: the channel already closed (process.connected === false) or a starter that is gone. Do not simply drop the early-death branch; that brings back the startup leak. If reading the code shows the open-channel rule cannot tell the two apart, say why in the commit and fall back to the reviewer's alternative: reserve the early-death fallback for a launcher that opts in explicitly.\n\nTESTS. Unit tests in packages/llm-client for both: a dead foreign pid with a live, connected channel does not call onParentGone; a dead pid with a closed channel does. An integration case in packages/web/tests/integration/serve-parent-watch.test.ts: NDX_PARENT_PID names a process that has already exited, the stand-in stays alive with its channel open, and the server keeps running; plus the existing watched case (a real starter killed) still stops it. Keep the Windows spawn options that task 64257fca added.\n\npackages/core/child-lifecycle.js twins parts of llm-client's process code; if a parent-watch twin exists there, change both and keep its parity test green. Patch changeset for @n-dx/llm-client (and @n-dx/core if touched). Never skip or weaken a test."
acceptanceCriteria:
  - "A process whose NDX_PARENT_PID names a dead non-parent but whose IPC channel is open and connected keeps running"
  - "A process whose starter died before the watch ran (channel closed, pid dead) still stops its own tree, so the startup leak does not return"
  - "Unit tests cover both cases, and serve-parent-watch.test.ts gains a dead-foreign-pid case with a live starter that passes on macOS"
  - "Any core twin of the parent watch changes in step, with its parity test green, and a patch changeset names every changed package"
  - "No test is skipped, removed or loosened and no timeout is raised"
priority: "high"
source: "Review of the #1237 stack, 2027-01-01; approved by the user (\"Yes, do all five\")."
blockedBy:
  - "10994075-faff-4693-9440-52ef29bfe3bd"
---

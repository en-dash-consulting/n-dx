---
id: "663ece46-f7c3-43a5-aac6-090d0c5a603e"
type: "task"
title: "Report a failed Windows taskkill as an incomplete tree kill"
slug: "report-a-failed-windows-taskkill-as-an"
shortTitle: "Report a failed Windows taskkill"
summary: "On Windows, when n-dx cannot run the tool that stops a command's whole process tree, it now says so instead of reporting that everything stopped."
description: "Review finding on en-dash-consulting/n-dx#1209 (Codex, \"Should fix\"), at `packages/llm-client/src/process-tree.ts` around line 1091.\n\n`terminateWindowsTree` swallows every outcome of `taskkill /PID <pid> /T /F`: a spawn that throws, an `error` event (ENOENT), and the deadline. `terminateProcessTree` then returns `notNeeded()` (`complete: true`). The reviewer injected a `spawnImpl` that throws ENOENT for `taskkill` and got `complete: true` with no warning, though only the direct child was signalled. A shell's workers can survive that fallback.\n\nChange:\n- `terminateWindowsTree` returns whether the tree walk ran: taskkill spawned and reported `close` before the deadline. A non-zero exit still counts as ran, as the existing comment explains (\"process not found\" during termination is a normal race). It also returns why it did not run: the spawn error code (ENOENT, EPERM…), `error` event, or `timeout`.\n- `terminateProcessTree` on Windows returns `complete: true` only when taskkill ran. Otherwise it returns a result that is not `complete`, with `failedLookups` naming the taskkill command and reason. Use a documented field or table state so `describeIncompleteTreeKill` can word it for Windows, e.g. \"could not run `taskkill /PID <pid> /T /F` (ENOENT); only the direct child was stopped, and processes it started may still be running\". Do not say \"process table\" for this case.\n- The direct-child fallback stays exactly as it is.\n- `terminateOwnTree` on Windows uses `terminateTreeByPidSync`. Check whether it can report the same way without changing its sync contract; if not, say so in the closing note.\n\nTests: extend the existing missing-`taskkill` unit test, which already asserts the direct kill, to also assert the result is not `complete` and names taskkill with ENOENT. Add a case for a taskkill that never reports back (timeout), and one for a non-zero exit, which stays complete. Add a unit test for the Windows warning wording. Run with `platform: \"win32\"` injected so they run on any host. Existing tests keep passing unchanged."
acceptanceCriteria:
  - "When taskkill cannot be spawned, errors, or times out on Windows, the tree kill's result is not complete and names the taskkill command and reason"
  - "A taskkill that ran and exited non-zero still reports complete"
  - "describeIncompleteTreeKill words the Windows case without mentioning a process table"
  - "The existing missing-taskkill test asserts the result as well as the direct kill; existing tests pass unchanged"
priority: "medium"
tags:
  - "llm-client"
  - "process-lifecycle"
  - "windows"
  - "review-finding"
blockedBy:
  - "d195d2c5-1e45-444d-86e9-f3470bf8f537"
---

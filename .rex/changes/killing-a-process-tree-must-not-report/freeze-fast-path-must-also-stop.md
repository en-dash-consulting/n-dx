---
id: "4716bd0f-bf55-4fb5-bb14-3978d92ba8a0"
type: "task"
title: "Freeze fast path must also stop descendants that left the process group"
slug: "freeze-fast-path-must-also-stop"
shortTitle: "Freeze fast path: stop out-of-group descendants"
summary: "When n-dx freezes and kills a runaway command, it now also finds and stops child processes that moved into a group of their own, and stops claiming full success when it could not check."
description: "Review finding on en-dash-consulting/n-dx#1209 (Codex, \"Must fix\"), at `packages/llm-client/src/process-tree.ts` around line 843.\n\nIn `freezeAndKillPosixTree`, the FAST PATH runs when `SIGSTOP` to the group (`-rootPid`) succeeds. It SIGKILLs the group, waits, and returns `notNeeded()` (`complete: true`) without reading the process table. `exec` detaches the root on POSIX, so with `NDX_POSIX_FREEZE_KILL=1` every exec timeout takes this path. A grandchild that started a group of its own (spawned `detached`) is outside the group, so it survives. The reviewer reproduced it: the grandchild wrote to the inherited pipe after the call returned `complete: true`, with no warning.\n\nChange:\n- Keep the group STOPPED while enumerating. After SIGSTOP to the group succeeds, read the process table with the same lookups and `TableReport` as the fallback path (`readProcessTable` with the lookup context). Find `rootPid`'s descendants: the stopped root and its stopped children keep their ppid links. SIGSTOP every descendant outside the group, repeating to a fixpoint under the same deadline as the fallback path. Then SIGKILL the group and each out-of-group descendant, leaves first, and wait.\n- Return `report.result()`, so an unread table or a fallback without state reports `complete: false` and callers warn, exactly as on the other paths. Never `notNeeded()` on this path.\n- Keep the fallback (no group) path as it is.\n\nTests:\n- An integration test (real processes, POSIX only): a DETACHED root (its own group, as `exec` spawns it) that spawns a separately detached grandchild, killed with `freeze: true`. Assert the grandchild is dead (`process.kill(pid, 0)` throws) and the result is `complete: true` where `ps` works.\n- The same with `ps` refused through the injected `spawnImpl`: on macOS the grandchild is still found (lsof), and `complete` is false because no state is known.\n- A unit test with an injected `killGroup`/`spawnImpl` where every lookup fails: the group is still frozen and killed, and the result is `table: \"unread\"`, `complete: false`.\n- Existing process-tree, exec-freeze-flag and test-gate-kill-tree tests keep passing unchanged."
acceptanceCriteria:
  - "With freeze on and a root that has its own process group, a descendant that started a separate group is found and killed; an integration test with a detached root and a separately detached grandchild proves it"
  - "The freeze fast path reads the process table while the group is stopped and returns the table report, never a blanket complete result"
  - "With every lookup refused on the freeze fast path, the group is still stopped and killed and the result is unread and not complete; a test pins it"
  - "Existing process-tree, exec-freeze-flag and test-gate-kill-tree tests pass unchanged"
priority: "high"
tags:
  - "llm-client"
  - "process-lifecycle"
  - "review-finding"
---

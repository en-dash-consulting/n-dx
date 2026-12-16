---
id: "53c358ff-0360-4a67-b685-b976a9327251"
type: "task"
title: "Fall back to a lookup that needs no setuid when ps is refused"
slug: "fall-back-to-a-lookup-that-needs-no"
shortTitle: "Non-setuid fallback when ps is refused"
summary: "Where the usual process lookup is blocked, as inside a sandbox on macOS, n-dx tries other ways of finding a command's child processes, so it can still stop all of them."
description: "Builds on the unread-table result from the previous task (`TreeKillResult`, `readProcessTable` with anchors, `TableReport`, committed in f29e08e85), in `packages/llm-client/src/process-tree.ts`.\n\nLookup order:\n- Linux: read `/proc/<pid>/stat` directly (pid, ppid, pgrp, state) before any subprocess. No exec, no setuid, and lsof is often absent there. Then `ps`.\n- macOS: `ps -A -o pid=,ppid=,state=`, then `/usr/sbin/lsof -b -w -a -d cwd -F pRg` (absolute path so it does not depend on PATH inside a sandbox; one descriptor per process so it does not walk every open file; `-b` so it cannot block on a stale mount), then `pgrep -P <pid>` walked per parent. Each under the same timeout as `ps` today.\n- Windows: unchanged.\n\nRules:\n- An empty result is not success. A non-zero exit, or a table that lacks our own pid, counts as unread, the same as `ps`. `pgrep` exits 1 on \"no match\": tell that apart from refused (exit 3, or the \"sysmond\" error on stderr).\n- lsof and pgrep give no process state. Such a table is \"read, state unknown\": the freeze path may keep counting unknown as frozen (existing rule), but the kill result records the source and that state was unknown, and never claims every process was confirmed stopped (`complete` stays false).\n- Every failed lookup is listed in `failedLookups`, including a `ps` that failed before a fallback succeeded; a table read by a fallback is still `read`.\n- Remove the stale paragraph in `readProcessTable`'s doc comment that says reading /proc is \"deliberately not done\".\n\nAlso fix, in the same file: in `terminateWindowsTree`, f29e08e85 joined a comment onto a code line (`const { command, args } = treeKillCommand(child.pid);    // Plain argv spawn, ...`). Put the comment back on its own lines above the statement, as it was before f29e08e85.\n\nFinding from 2026-12-15, for the closing note and PR description: under a Seatbelt profile with hench's base rules, `/bin/ps` (setuid) cannot be exec'd (\"Operation not permitted\"), and `pgrep -P` is refused too because it needs `mach-lookup com.apple.sysmond`, which `SANDBOX_MACH_SERVICES` does not grant. `/usr/sbin/lsof -b -w -a -d cwd -F pRg` works there: it lists a sandboxed child and a child that started its own process group, each with the right ppid. A non-setuid copy of `ps` prints nothing with exit 0. Leave the sandbox profile alone.\n\nTests: an integration test (it spawns real processes) that refuses only `ps` through the injected `spawnImpl`, delegating every other command to the real spawn, and proves a child that started its own process group is found and killed. Unit tests for the parsers (lsof `-F pRg` fields, `/proc/<pid>/stat` with a command name containing spaces and parentheses) and for pgrep exit 1 versus refused. Do not change what `packages/hench/tests/integration/test-gate-kill-tree.test.ts` asserts."
acceptanceCriteria:
  - "With ps refused and a non-setuid fallback available, a child that started its own process group is found and killed; an integration test proves it by refusing only ps"
  - "Linux reads /proc/<pid>/stat before spawning anything; macOS tries ps, then /usr/sbin/lsof -b -w -a -d cwd -F pRg, then pgrep -P; Windows is unchanged"
  - "An empty or failed fallback, or one whose table lacks our own pid, counts as unread; pgrep's no-match exit is told apart from refused"
  - "A table from a fallback without process state is reported as read with state unknown, and the kill result does not claim every process was confirmed stopped"
  - "The two test-gate-kill-tree tests pass with ps refused on macOS, without changing what they assert"
  - "Behaviour where ps works is unchanged on Linux, macOS and Windows, shown by the existing process-tree tests passing"
priority: "medium"
tags:
  - "llm-client"
  - "process-lifecycle"
  - "sandbox"
blockedBy:
  - "421bb39e-7999-438d-9832-ce42969670a2"
---

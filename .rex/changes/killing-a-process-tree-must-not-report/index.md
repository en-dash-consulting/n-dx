---
id: "634515dc-4401-4bb4-b6e0-0a590adacdde"
type: "change"
title: "Killing a process tree must not report success when the process table cannot be read"
slug: "killing-a-process-tree-must-not-report"
shortTitle: "Process-tree kill fails silently when ps is refused"
summary: "When n-dx stops a command that has run too long, it looks up that command's child processes so none are left running. Where the lookup is refused, as inside a sandbox on macOS, it currently assumes there are no children and reports success, so a process can be left behind with no warning. This makes the lookup work in more places and says so when it cannot."
intent: "What exists today: `packages/llm-client/src/process-tree.ts` signals a process group and then calls `readProcessTable()` (around line 361), which runs `ps -A` to find children that started a process group of their own. `captureStdout()` in the same file returns an empty string on any failure. A refused `ps` is therefore read as \"no children\": the kill reports success, nothing is warned, and a child with its own group survives.\n\nEvidence: with `ps` refused, two tests in `packages/hench/tests/integration/test-gate-kill-tree.test.ts` fail because one process really does survive (they check with `process.kill(pid, 0)`). Seen in a hench gate on 2026-12-15.\n\nReach: an ordinary `ndx work` gate should be unaffected, because the sandbox wraps the test command while the kill comes from hench's own process outside it, where `ps` works. That is from reading `test-runner.ts` and is not tested. It matters when n-dx itself runs inside a sandbox: an assistant's own sandbox, or a gate that tests hench.\n\nDesign:\n- A failed process-table read is distinguishable from an empty one. The kill result says the table could not be read, and the caller warns.\n- When `ps` fails, fall back to a way of listing children that is not setuid. In a plain macOS sandbox `pgrep -P` worked where `ps` was refused; this is not yet tried under hench's own sandbox profile or on Linux.\n- `packages/core/child-lifecycle.js` is meant to mirror this file. No `ps` call was found there on a first look; confirm whether it has the same gap by another route.\n\nNot in scope: changing any sandbox profile, and loopback binding inside the sandbox (PR #1191).\n\nDelivery: a small change against main, outside the testing-health stack's first wave. Until it lands, a hench gate on macOS inside a sandbox keeps two failing tests, which are correct to fail."
acceptanceCriteria:
  - "When the process table cannot be read, the tree kill's result says so and does not report that every process was stopped"
  - "A caller that receives that result prints a warning naming the command that could not be run"
  - "With `ps` refused and a non-setuid fallback available, a child that started its own process group is found and killed; a test proves it by refusing only `ps`"
  - "With every lookup refused, the kill still signals the process group and reports the table as unread; a test pins it"
  - "The two `test-gate-kill-tree` tests pass with `ps` refused on macOS, without changing what they assert"
  - "`packages/core/child-lifecycle.js` is checked for the same gap, and the closing note says what was found and what, if anything, changed there"
  - "Behaviour where `ps` works is unchanged on Linux, macOS and Windows, shown by the existing process-tree tests passing"
amends: [{"target":"321d16f7-f93f-4479-a2e1-a76c762d2356","delta":"added","summary":"Process-tree kill reports an unreadable process table and falls back when ps is refused","criteria":{"add":[{"id":"c1","text":"Stopping a command also stops children that started a process group of their own."},{"id":"c2","text":"When the list of running processes cannot be read, the stop does not report full success, and the user is warned."},{"id":"c3","text":"Where the usual process lookup is refused, as inside a sandbox on macOS, another lookup is tried before giving up."}]},"proposed":"When n-dx stops a command it started, every process that command started is stopped too, or n-dx says which it could not confirm.","under":"e4095b61-f0b8-4aa2-b233-47ebfde64dba","title":"Stopping a command stops every process it started","type":"capability"}]
priority: "medium"
tags:
  - "llm-client"
  - "hench"
  - "sandbox"
  - "process-lifecycle"
source: "ndx-capture"
---

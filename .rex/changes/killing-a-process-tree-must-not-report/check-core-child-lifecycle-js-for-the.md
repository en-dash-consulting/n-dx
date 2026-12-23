---
id: "8980c8bc-bfc1-410f-96d1-3cf2281b0b97"
type: "task"
title: "Check core child-lifecycle.js for the unread-process-table gap"
slug: "check-core-child-lifecycle-js-for-the"
shortTitle: "Check core child-lifecycle for the gap"
summary: "Confirms whether the part of n-dx that stops its own helper programs has the same blind spot, and records what was found."
description: "`packages/core/child-lifecycle.js` is meant to mirror `packages/llm-client/src/process-tree.ts`. A first read on 2026-12-15 found no `ps` call there: its POSIX path signals the process group only (`terminateProcessGroup`, `groupHasMembers`, `waitForGroupExit`), and Windows uses `taskkill /T /F`. So it never claims to have read a process table, and it cannot report false success that way; but a child that started a process group of its own is never swept there.\n\nDo: confirm that reading by tracing every POSIX kill path in `child-lifecycle.js` (and anything it calls), and check `tests/unit/tree-kill-parity.test.js` for what \"mirror\" covers. Write the finding into the closing note: whether the gap exists, by which route, and what changed (expected: nothing). Do not add a descendant sweep here; if one is wanted it is its own change, which the user decides. A code change is in scope only if a real false-success path is found, and then only the smallest fix with a test."
acceptanceCriteria:
  - "packages/core/child-lifecycle.js is checked for the same gap, and the closing note says what was found and what, if anything, changed there"
  - "No descendant sweep is added to child-lifecycle.js in this task"
priority: "low"
tags:
  - "core"
  - "process-lifecycle"
---

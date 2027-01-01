---
id: "eaa1421b-71f8-4e46-b906-6303b3051f50"
type: "task"
title: "A failed Windows tree kill never claims the direct child was stopped before the fallback has run"
slug: "a-failed-windows-tree-kill-never"
shortTitle: "Honest taskkill-failure wording"
summary: "When stopping a program and everything it started fails on Windows, n-dx warns that only the program itself was stopped. It says that before it has even tried, and even when stopping the program fails too. This rewords the warning so it is true either way."
description: "Review finding on #1245 (packages/core/child-lifecycle.js:451). warnIfTaskkillFailed prints \"only the direct child was stopped\" from both callers (lines ~497 and ~578) while the target is still alive, before terminateChildProcess or escalateTermination runs. If taskkill exits 1 and the direct signal is refused, the line is false. llm-client's describeIncompleteTreeKill (packages/llm-client/src/process-tree.ts ~815, and the comments at ~385 and ~1305) gives the same assurance; that wording predates #1245, but #1245 routes the new taskkill-exit failure through it.\n\nFIX. In both packages use wording that holds whether or not the fallback works, for example: \"the fallback targets only the direct child, and the process tree may still be running\". Do not infer what was stopped from a pid probe. Keep the taskkill command and its exit code in both diagnostics. Update every test that pins the old text (packages/llm-client/tests/unit/process-tree.test.ts, tests/unit/child-lifecycle.test.js, tests/unit/tree-kill-parity.test.js).\n\nTESTS. Cover a fallback that is refused or has no effect (the child never emits exit) alongside one that emits exit, in core and llm-client, each asserting the exit code is in the message. Amend the existing patch changeset (.changeset/taskkill-nonzero-incomplete.md) if its wording repeats the claim. Never skip or weaken a test."
acceptanceCriteria:
  - "Neither package's message says the direct child was stopped; both say the fallback targets only the direct child and the tree may still be running"
  - "Both diagnostics still name the taskkill command and its exit code"
  - "Core and llm-client each test a refused or ineffective fallback and a fallback that emits exit"
  - "tree-kill-parity and every process-tree and child-lifecycle test pass; nothing is skipped, removed or loosened"
priority: "high"
source: "Review of the #1237 stack, 2027-01-01; approved by the user (\"Yes, do all five\")."
blockedBy:
  - "ba1a60fe-9903-4306-9679-68fc03c9e499"
---

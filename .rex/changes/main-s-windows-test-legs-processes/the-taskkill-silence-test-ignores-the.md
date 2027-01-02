---
id: "6b7832c1-ad85-4a8a-92c7-4f973ee711ec"
type: "task"
title: "The taskkill-silence test ignores the caller's debug settings and really tests an already-exited child"
slug: "the-taskkill-silence-test-ignores-the"
shortTitle: "Isolate the taskkill-silence test"
summary: "One test checks that n-dx prints nothing when a Windows kill fails only because the program had already finished. It breaks when a developer has lifecycle debugging switched on, and it does not quite set up the situation its name describes. This fixes both."
description: "Review finding on #1245 (tests/unit/child-lifecycle.test.js:297, \"stays silent when taskkill exits non-zero after the child had already exited\"). Reproduced with NDX_DEBUG_LIFECYCLE=1 node_modules/.bin/vitest run tests/unit/child-lifecycle.test.js -t \"stays silent when taskkill\": it expected \"\" and received the normal strategy trace \"[child-lifecycle] taskkill /PID 9876 /T /F\". Also, makeFakeSpawn schedules the killer's close at 0 ms and the child exits at 2 ms, so the case exercises an exit during the grace period, not a child that had already exited.\n\nFIX. Pass env: {} to terminateTree so the case does not read the caller's debug settings. Make the child close before the killer emits close, in the same callback, so the title is true. Check other cases in the file that capture stderr for the same dependence and fix them the same way. Test-only; never skip or weaken a test."
acceptanceCriteria:
  - "The case passes with and without NDX_DEBUG_LIFECYCLE=1 set in the caller's environment"
  - "The child has exited before taskkill reports its exit code, in the same callback"
  - "Every case in tests/unit/child-lifecycle.test.js passes; nothing is skipped, removed or loosened"
priority: "medium"
source: "Review of the #1237 stack, 2027-01-01; approved by the user (\"Yes, do all five\")."
blockedBy:
  - "ba1a60fe-9903-4306-9679-68fc03c9e499"
---

---
id: "ba1a60fe-9903-4306-9679-68fc03c9e499"
type: "task"
title: "Report a Windows tree kill as incomplete when taskkill fails and only the direct child was stopped"
slug: "report-a-windows-tree-kill-as"
shortTitle: "Incomplete tree kill when taskkill fails"
summary: "On Windows, when the tool that stops a whole group of programs fails, n-dx falls back to stopping only the main program but still reports that everything was stopped. This makes it say the stop was incomplete, so programs left running are not mistaken for gone."
description: "From the 2026-12-17 review of #1226 (thread at packages/web/tests/e2e-ui/helpers/fixture-project.ts, \"Distinguish a failed tree kill from a successful fallback on the dashboard alone\"). Still present at #1226's head 05f01b85a; #1233 only documented it.\n\nCAUSE. runTaskkill in packages/llm-client/src/process-tree.ts counts every taskkill `close` as success (\"Any exit code counts\"). terminateWindowsTree then waits for the child and, if it is still running, stops the direct child alone. terminateProcessTree returns not-needed (complete), so describeIncompleteTreeKill reports nothing. In review, an injected close(1) with the dashboard still running: after five seconds the fallback killed only the dashboard and stopDashboardAndWait resolved. A descendant can still hold the fixture directory open when the e2e-ui specs delete it.\n\nFIX. Keep taskkill's exit code. When it is nonzero and the child is still running after the wait (so the direct-child fallback was needed), return a failed lookup naming taskkill and its exit code, making the result incomplete (treeWalkFailed) so describeIncompleteTreeKill names it. A nonzero exit after the child had already exited (the usual \"process not found\" race) stays complete. Mirror the rule in packages/core/child-lifecycle.js terminateTree. Correct stopDashboardAndWait's docstring, which since #1233 says a taskkill \"still exiting 0\" goes unnoticed: state the actual rule.\n\nSEQUENCING. Builds on #1226 (the helper's Windows path). Same function as task 4391fb11 (sweep descendants taskkill /T missed); whichever lands second merges with the first. Same helper file as the sibling POSIX-query task; land them one after the other. Product change: patch changeset for @n-dx/llm-client (and @n-dx/core if child-lifecycle.js changes).\n\nNever skip, weaken or delete a test, and never raise a timeout."
acceptanceCriteria:
  - "On win32, a taskkill that closes with a nonzero exit while the child is still running, where the fallback stops only the direct child, makes terminateProcessTree report an incomplete kill naming taskkill and its exit code"
  - "A taskkill that closes nonzero after the child has already exited is still reported complete"
  - "Fail-first: a stop-dashboard-and-wait.test.ts case beside the ENOENT case, where taskkill starts, exits nonzero, and the dashboard exits only on the fallback signal, expects the stop to reject; the current helper resolves"
  - "packages/core/child-lifecycle.js terminateTree follows the same rule and tests/unit/tree-kill-parity.test.js passes"
  - "stopDashboardAndWait's docstring states the actual rule for taskkill's exit code"
  - "No timeout is raised and no test is skipped, removed or loosened"
priority: "medium"
tags:
  - "windows"
  - "process-tree"
  - "llm-client"
  - "core"
source: "Review of #1226 (2026-12-17), confirmed unaddressed at 05f01b85a; approved by the user (\"Yes to all three\")."
---

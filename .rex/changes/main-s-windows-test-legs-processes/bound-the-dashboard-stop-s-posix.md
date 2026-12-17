---
id: "624fde87-1f30-47b9-953f-16348cdae96c"
type: "task"
title: "Bound the dashboard stop's POSIX process query inside its deadline"
slug: "bound-the-dashboard-stop-s-posix"
shortTitle: "POSIX dashboard stop: query inside the deadline"
summary: "On macOS and Linux, the test helper that stops the dashboard first asks the system for a list of running programs, and that question is neither timed nor counted against the stop's time limit. This makes a slow or failed answer show up as a named failure instead of a silent success, and still stops the dashboard."
description: "From the 2026-12-17 review of #1226 (thread at packages/web/tests/e2e-ui/helpers/fixture-project.ts, \"Include the POSIX process query in the stop deadline\"). Still present at #1226's head 05f01b85a.\n\nCAUSE. On POSIX, stopDashboardAndWait lists descendants through descendantPids, a synchronous execFileSync(\"ps\", ...) with no timeout, before it sends SIGTERM. It then waits for the dashboard's exit with within(exited, timeoutMs, ...), a fresh budget. So the query's time is not counted: in review, with a 20 ms bound, a stubbed query answering empty after 90 ms and a dashboard exiting on SIGTERM, the helper resolved after 93 ms. The deadline check in the descendant loop never ran. A query that throws also skips SIGTERM, leaving the dashboard running.\n\nFIX (test helper only). Run the process-table query asynchronously (execFile), bounded by the stop's deadline. Send SIGTERM to the dashboard whether the query answers, fails or runs late. Wait for the dashboard's exit with the remaining budget (deadline minus now), not a fresh timeoutMs. Reject naming the process query step when it fails or runs past the deadline, even when it found no descendants.\n\nSEQUENCING. The helper's current shape comes from #1226; build on #1226 (or main once it merges). Same file as the sibling task on a failed Windows tree kill; land them one after the other.\n\nNever skip, weaken or delete a test, and never raise a timeout."
acceptanceCriteria:
  - "On POSIX, stopDashboardAndWait makes no synchronous child-process call; the process query is asynchronous and its time counts against timeoutMs"
  - "Fail-first: with a 20 ms bound, a process query that answers empty after 90 ms and a dashboard that exits on SIGTERM, the stop rejects naming the process query step; the current helper resolves"
  - "Fail-first: a process query that fails still leads to SIGTERM on the dashboard, and the stop rejects naming the query; the current helper never signals the dashboard"
  - "The dashboard exit wait uses the remaining budget, not a fresh timeoutMs"
  - "The existing stop-dashboard-and-wait.test.ts cases and both manual-dashboard-cleanup.test.ts cases still pass; no timeout is raised and no test is skipped, removed or loosened"
priority: "medium"
tags:
  - "web"
  - "flaky-test"
  - "posix"
source: "Review of #1226 (2026-12-17), confirmed unaddressed at 05f01b85a; approved by the user (\"Yes to all three\")."
---

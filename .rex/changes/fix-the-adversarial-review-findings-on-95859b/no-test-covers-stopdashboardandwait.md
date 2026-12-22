---
id: "97b475b8-d8aa-4839-9635-9a8e6d33e825"
type: "task"
title: "No test covers stopDashboardAndWait rejecting when a POSIX descendant does not exit"
slug: "no-test-covers-stopdashboardandwait"
shortTitle: "Test the POSIX descendant timeout"
description: "Verdict: should-fix (cheap). Severity low. Introduced by #1226; lands on a branch from #1226's head.\n\nThe POSIX unit tests in packages/web/tests/unit/helpers/stop-dashboard-and-wait.test.ts mock the ps table as empty, so the descendant wait loop never runs; reverting the new `did not exit within` rejection for descendants back to a silent return fails nothing.\n\nFix: one unit test where the ps table lists a child of the dashboard pid and process.kill(child, 0) keeps succeeding; assert the helper rejects naming that pid."
acceptanceCriteria:
  - "A unit test fails if stopDashboardAndWait returns silently when a POSIX descendant outlives the wait"
priority: "low"
tags:
  - "ndx-adversarial-review"
  - "severity:low"
source: "ndx-adversarial-review"
---

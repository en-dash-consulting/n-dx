---
id: "fc8a9580-7494-449d-afae-efb740f5922e"
type: "task"
title: "The remaining-budget test pins the exit wait to exactly the time left after the query"
slug: "the-remaining-budget-test-pins-the"
shortTitle: "Pin the remaining exit budget"
summary: "A test of the dashboard stop checks that the wait for the dashboard's exit gets no more than the time left after the process query, but it would also pass if that wait got no time at all. This makes it check the exact amount, on a fake clock."
description: "Review finding on #1243 (packages/web/tests/unit/helpers/stop-dashboard-and-wait.test.ts, \"waits for the dashboard's exit with the budget left after the query, not a fresh bound\"). The test asserts only budget <= 40, which accepts 0 ms: a helper that subtracted the query time twice would leave a real dashboard no time to shut down and still pass. It also runs on a real timer and reads Date.now() inside the helper, which the wall-clock inventory scanner cannot see here.\n\nFIX. Use the file's useFakeClock() before starting the stop. With a 60 ms query under a 100 ms limit: the stop is still pending at 99 ms, rejects at 100 ms, and the message says the exit step had 40 ms. A second case: a dashboard that exits at 90 ms makes the stop succeed. Together they catch a fresh bound and a shortened one.\n\nTest-only. Never skip, weaken or delete a test, and never raise a timeout."
acceptanceCriteria:
  - "On the fake clock, with a 60 ms query and a 100 ms limit, the stop is still pending at 99 ms and rejects at 100 ms naming 40 ms for the exit step"
  - "A dashboard that exits at 90 ms under the same query and limit makes the stop succeed"
  - "No real timer or sleep is added; the unit-tier and wall-clock inventory policies stay green"
  - "Every case in stop-dashboard-and-wait.test.ts and manual-dashboard-cleanup.test.ts passes; nothing is skipped, removed or loosened"
priority: "high"
source: "Review of the #1237 stack, 2027-01-01; approved by the user (\"Yes, do all five\")."
blockedBy:
  - "624fde87-1f30-47b9-953f-16348cdae96c"
---

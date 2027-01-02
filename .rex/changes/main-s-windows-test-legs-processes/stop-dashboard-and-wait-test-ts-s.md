---
id: "536e114b-28e3-487c-8cfb-4708af67b23a"
type: "task"
title: "stop-dashboard-and-wait.test.ts's outliving-descendant case times out on the asynchronous process query"
slug: "stop-dashboard-and-wait-test-ts-s"
shortTitle: "Fake-clock descendant test vs async ps"
summary: "One test of the dashboard stop helper now hangs until its 30-second limit every time. A change on main moved it to a fake clock while this stack changed the helper to ask for the process list asynchronously, and the two do not fit together. This makes the test pass again without weakening what it checks."
description: "Found 2026-12-30 while verifying task 64257fca. In packages/web/tests/unit/helpers/stop-dashboard-and-wait.test.ts, \"stopDashboardAndWait on POSIX > rejects naming a descendant that outlives the wait, after the dashboard itself exits\" fails with TestTimeoutError at 30000 ms, deterministically: 5 of 5 runs alone, and in the full web suite.\n\nWHERE. Fails on GitHub's #1243 head (origin/fix/dashboard-stop-posix-query, 605f8e99d) and everywhere above it. Passes on main (e2faebc05).\n\nCAUSE (to confirm). Main's 5f1b27387 (\"Run the stop-dashboard-and-wait deadline tests on fake timers\") rewrote this case for main's helper, whose process query was a synchronous execFileSync: it fakes setTimeout, clearTimeout, setImmediate, clearImmediate and Date, then calls expectRejectionAfter(stopDashboardAndWait(dashboard, 50), /did not exit within 50ms: 4243$/, 100). On this stack (task 624fde87) the query is an asynchronous execFile, bounded by within() and aborted through an AbortController, and the exit wait and the descendant poll each schedule their own timers. When main was merged up the stack, the fake-clock test met the asynchronous helper, and the stop never settles inside the advanced 100 ms. Find the exact reason before changing anything: it may be the order of timers against advanceTimersByTimeAsync, a timer the fake clock does not cover, or the helper itself (the descendant poll, or a deadline computed before Date was faked).\n\nFIX. Make the case pass on the asynchronous helper while still asserting what it asserts: the dashboard exits, a descendant that never exits makes the stop reject naming its pid and the 50 ms bound, and the case stays on the fake clock (the unit-tier guard forbids real sleeps). If the helper is wrong, fix the helper and say so. Keep every other case in the file passing.\n\nNever skip, weaken or delete a test, and never raise a timeout or the advance window to hide the hang."
acceptanceCriteria:
  - "The case passes on the asynchronous process query, and still asserts the descendant's pid and the 50 ms bound in the rejection and that the dashboard exited"
  - "The case stays on the fake clock; no real sleep is added and tests/unit-tier-wait-scan.mjs (or the unit-tier guard) stays green"
  - "The cause is named in the commit message: a test that did not fit the asynchronous helper, or a helper bug"
  - "Every case in stop-dashboard-and-wait.test.ts and manual-dashboard-cleanup.test.ts passes; no test is skipped, removed or loosened and no timeout or advance window is raised"
priority: "high"
source: "Verification of 64257fca, 2026-12-30; approved by the user (\"Fix it first\")."
blockedBy:
  - "624fde87-1f30-47b9-953f-16348cdae96c"
---

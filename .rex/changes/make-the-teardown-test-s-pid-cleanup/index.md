---
id: "4d726ea7-0785-498e-bdd0-89f6d84a5958"
type: "change"
title: "Make the teardown test's pid cleanup safe against empty pid files and vanished processes"
slug: "make-the-teardown-test-s-pid-cleanup"
shortTitle: "Teardown test pid cleanup: empty pid files and vanished processes"
summary: "Review of the orphan fix found that the dashboard teardown test could, in a rare race, signal its own test runner, and could skip cleaning up a leftover process. This makes its cleanup safe."
intent: "Review on en-dash-consulting/n-dx#1221 (comments 4956822099 and 4956822103) on `packages/web/tests/integration/server-teardown-children.test.ts`:\n\n1. `recordPid` waits for the pid file to exist, then reads it. The writers (`tests/fixtures/orphan-tree/preload.mjs`, `leaf.mjs`) use `writeFileSync`, so a read can land between file creation and the write and see \"\". `Number(\"\")` is 0, `isAlive(0)` is true, and afterEach then calls `process.kill(0, \"SIGKILL\")`, which on POSIX kills the runner's whole process group.\n2. afterEach does `for (const pid of recorded.splice(0)) if (isAlive(pid)) process.kill(pid, \"SIGKILL\")`. A process that exits between the probe and the kill throws ESRCH, aborting the loop with the list already emptied, so later pids (the shell-started leaf) are never attempted."
touches:
  - "8abe3c45-9434-4862-aeee-0f56f107d130"
priority: "high"
discoveredFrom: {"item":"24f554cf-1838-4746-afb7-21ff9a01208d"}
tags:
  - "test-hygiene"
  - "web"
  - "review-fix"
---

---
id: "0ddc7416-286c-4da2-90e3-ee675ca94fe3"
type: "task"
title: "Fix the three tests that run out of time"
slug: "scale-server-start-waits-to-the"
summary: "Three tests sometimes give up waiting before a busy CI machine finishes. This finds out what each one was waiting for and fixes that, or gives it a wait that suits the machine."
description: "Causes, from the CI logs, 2026-12-28:\n\n1. tests/e2e/mcp-transport.test.js: waitForServer waits a fixed 8000 ms, inside a beforeAll limited to 15000 ms. It failed twice on the Intel Mac job (jobs 159576714083 and 162141524665), with no output from the server and no early exit. Other tests in the same jobs started the same server. The whole passing file takes up to 7.3 s there, so the limit has almost no margin: time is the cause. Derive the wait from BUDGET_MULTIPLIER (the pattern in packages/lang-kit/tests/helpers/call-within-budget.ts, default multiplier 20; aim for about 40 s) and keep the hook's limit above it.\n\n2. packages/web/tests/integration/branch-health-conflicts.test.ts, and branch-health-collect.test.ts beside it: hit the 30000 ms test limit on Windows (jobs 143672056910, 150237229619, 154640775977). These tests run many real git and rex commands. In job 154640775977 tests in the collect file that take 2 to 3 s went to 25 to 36 s for a stretch and then recovered, so the runner slowed about tenfold: time is the cause, not a hang. Give the tests in these two files a limit derived from BUDGET_MULTIPLIER (about 120 s) and leave the suite's default alone.\n\n3. packages/web/tests/integration/hub-update-restart.test.ts: \"waiting for quiet\" ran out after 30 s in both of its tests in one job (158039153242, 2026-12-22, Intel Mac), where both normally finish in 3 to 10 s. That looks stuck, not slow, so DO NOT raise the limit. The cause is not known: the failure does not say what kept the hub busy, and nine local runs, six of them at once, all passed. Make it say so next time: when the wait for quiet runs out, print the last GET /api/hub/live-work answer (runs, pausedRuns, forwarding, commands, unchecked and the rest), the hub's log lines and the fake loop's log. Do the same for its other waits where a last state exists. If reading the code shows a real way for the hub to stay busy, describe it in the commit message; do not change packages/web/src for this task.\n\nBoth waits must keep failing at once when the server exits early, with its output. mcp-transport's failure should include the server's stdout as well as stderr, and whether the port file existed.\n\nChecked and left out: rollback-directories (fixed by 504e3f926), hub-adopted-pid-guard (fixed by 76d712968 and 316598e41), and routes-run-commands (open task 04c0dc00-68a7-452f-a07d-6991d1e3def7)."
acceptanceCriteria:
  - "The commit message records the cause for mcp-transport and the branch-health tests, and says plainly that the hub-update-restart cause is not yet known"
  - "A limit is raised only where time was the cause, and it derives from BUDGET_MULTIPLIER; hub-update-restart's limits are unchanged"
  - "A server that exits early still fails at once with its output"
  - "When a wait runs out, the failure says what state it last saw; for the hub that is its last live-work answer"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---

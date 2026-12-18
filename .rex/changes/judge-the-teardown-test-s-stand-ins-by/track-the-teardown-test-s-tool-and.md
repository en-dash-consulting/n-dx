---
id: "32313d32-6f1c-47e1-8944-eb340b15a4d4"
type: "task"
title: "Track the teardown test's tool and leaf through the stand-in liveness probe"
slug: "track-the-teardown-test-s-tool-and"
shortTitle: "Teardown test stand-in liveness"
summary: "Have the test's stand-in processes report in over a connection, and judge and clean them up by that connection rather than by process number."
description: "Test-side only; no product source changes. Addresses en-dash-consulting/n-dx#1221 review comment 4957072884.\n\n1. `packages/web/tests/fixtures/orphan-tree/preload.mjs` and `leaf.mjs`: when `NDX_STAND_IN_LIVENESS_PORT` (the `LIVENESS_PORT_ENV` of `packages/web/tests/helpers/stand-in-liveness.ts`) is set, connect to 127.0.0.1 on that port and send one line `{\"name\",\"pid\"}`, the same protocol as `standInReportScript`. The tool registers as `<tool>` (hench or sourcevision), the leaf as `<tool>-leaf`. A connection error exits the process (the preload must use the real exit it saved, not the no-op), so a closed connection always means a dead stand-in. The socket must not keep a process alive beyond what it already does, and must not change the stop-signal behaviour added earlier (exit goes through after SIGTERM/SIGINT). Stop writing `<tool>.pid` and `<tool>.leaf.pid`.\n2. `packages/web/tests/integration/server-teardown-children.test.ts`: each case starts its own probe (`startLivenessProbe`) before `boot()` and passes `[LIVENESS_PORT_ENV]: String(probe.port)` in the server's env (it reaches the tool and leaf the same way `NDX_TEST_ORPHAN_DIR` does). Wait for both names with `probe.waitForRegistered([tool, `${tool}-leaf`], 60_000)`. After killing the server, assert within GONE_WITHIN_MS that `probe.alive()` contains neither name (one assertion naming every survivor). afterEach: `probe.killSurvivors()` then `await probe.close()`, after the server kill. Remove the pid-file reading, `recorded`, `isAlive` and the PID-based assertion. Same cases, same timeouts.\n3. `packages/web/tests/helpers/stand-in-liveness.ts`: make `killSurvivors` attempt every still-connected stand-in even when one kill throws a non-ESRCH error, then throw one error naming each failure after the loop (keep ignoring ESRCH). `manual-dashboard-cleanup.test.ts` also uses it; keep its behaviour otherwise unchanged.\n4. Delete `packages/web/tests/helpers/orphan-pids.ts` and `packages/web/tests/unit/helpers/orphan-pids.test.ts` if nothing else uses them (they become dead: no pid files, no PID probes).\n5. Regression tests in `packages/web/tests/integration/helpers/stand-in-liveness.test.ts` (beside the existing probe tests): (a) two stand-ins, close the first one's connection (kill it), keep the second connected; an injected kill that would succeed for any pid (the old pid \"answers\") is called only with the second stand-in's pid; (b) killSurvivors with an injected kill throwing EPERM for the first still-connected stand-in still attempts the second, then throws naming the first.\n6. Do not skip, weaken or delete any teardown case, and do not raise timeouts. Note: in hench's sandbox loopback and ps are unavailable, so these integration tests cannot pass there; they are verified outside the sandbox."
acceptanceCriteria:
  - "The teardown test judges the tool and the leaf alive only by their open probe connections, never by a PID probe"
  - "afterEach only signals stand-ins whose probe connection is still open, so an exited stand-in's recycled PID is never signalled"
  - "A regression test shows an injected kill sees only the still-connected stand-in after another stand-in's connection closed, even though any pid would answer"
  - "killSurvivors attempts every still-connected stand-in after a non-ESRCH failure and reports the failures after the loop"
  - "server-teardown-children.test.ts, stand-in-liveness.test.ts and manual-dashboard-cleanup.test.ts pass outside the sandbox and leave no sourcevision analyze or orphan-tree leaf process behind"
  - "Only files under packages/web/tests change"
priority: "high"
tags:
  - "test-hygiene"
  - "web"
  - "review-fix"
---

---
id: "c41f40a9-afb9-4e79-8ed1-7c44461cfe57"
type: "change"
title: "Retry a sidecar on a new port when it loses its port before answering"
slug: "retry-a-sidecar-on-a-new-port-when-it"
shortTitle: "Sidecar start: retry when its port is taken"
summary: "An extension's page can fail to open, and the failure counts as a crash, when another program grabs the port the hub had just chosen for it. The hub will pick another port and try again, which also stops a test that fails at random."
intent: "Failure: CI run 52597952417, job 162756085879 (Linux, Node 26), packages/web/tests/integration/hub-sidecars.test.ts line 369, \"leaves a sidecar stopped on purpose while a request revalidates its plan stopped\": recentCrashes was 1, expected 0.\n\nCause: the sidecar's first start failed and was counted as a crash; the deliberate stop was not miscounted. The test ran 85 ms, below the 250 ms settle (SIDECAR_SETTLE_MS) that a successful start cannot beat, and it never checks its first ensure(). SidecarManager.start() (packages/web/src/hub/sidecars.ts) gets a port from freePort(), which closes its listener before the sidecar binds. Reproduced exactly (404 refused, stopped, recentCrashes 1) by taking the port in that gap; a control run gave 0. Inferred: that CI lost the port this way, since its sidecar log is gone. In the product, a lost port gives the user a 503 and counts toward the backoff after three crashes in five minutes.\n\nFix in SidecarManager.start():\n1. When the child exits by itself before its first healthy answer because its port was lost, choose another port and start again within the same ensure(), without recording a crash. Port lost means: that port is still held by another process, or the output this launch wrote to the log reports EADDRINUSE for that port. Read only output written since this launch, because the log is appended to.\n2. Bound it with a small named constant. When the attempts run out, answer 503 as today and record one crash. All attempts share the one start timeout (SIDECAR_START_TIMEOUT_MS); do not raise it.\n3. Any other exit before a healthy answer still counts as a crash at once and is not retried.\n4. A stop, a disable or a hub shutdown during a retry wins: nothing further is spawned, the request is refused as it is today, and no process is left running. letGo() raises the generation on every exit, so re-read it for each attempt instead of comparing against the one taken at the start.\n5. Unchanged: a sidecar that exits after another server on its port answered health with 200. The existing test \"never marks running a sidecar that loses its port to a server that answers health first\" (503, recentCrashes 1) must pass unedited.\n\nIn the failing test, assert that the first ensure() is ok, so a failed start is reported where it happens. Update the \"Lazy start\" and \"Crash handling\" bullets in docs/architecture/extensions.md. Add a patch changeset for @n-dx/web only; read .claude/skills/ndx-release-notes/SKILL.md first. Never skip, weaken or delete a test, and never raise a timeout."
acceptanceCriteria:
  - "A test takes the sidecar's port before it binds, by a holder that does not answer health with 200, and ensure() then answers ok on a different port with recentCrashes 0; the test fails without the retry"
  - "A test shows that when every attempt loses its port, ensure() answers 503 after the bounded number of attempts and records exactly one crash"
  - "A test shows a sidecar that exits before answering for any other reason is started once and records one crash"
  - "A test shows that stopping the sidecar during a retry leaves it stopped, records no crash and leaves no process running"
  - "The existing test for a server that answers health first on the lost port passes unedited"
  - "The test for a sidecar stopped on purpose during revalidation asserts that its first start succeeded"
  - "docs/architecture/extensions.md describes the retry, and one patch changeset for @n-dx/web exists"
touches:
  - "3a95f9ce-cc60-4ca1-a2f9-89cdbfc7f14d"
priority: "high"
tags:
  - "extensions"
  - "hub"
  - "sidecar"
  - "ci"
  - "flaky-test"
source: "ndx-capture"
---

---
id: "5a467481-0fc0-4b8f-8d78-575284c6f58f"
type: "change"
title: "Stop the teardown test's stand-ins over their probe connection, never by a client-reported PID"
slug: "stop-the-teardown-test-s-stand-ins"
shortTitle: "Teardown stand-ins: stop by connection, never signal"
summary: "Review found the test cleanup could still force-kill whatever process number a connected program claimed, and that the test's helper processes could outlive a vanished test. This makes cleanup ask each helper to exit over its connection and has helpers exit whenever that connection ends."
intent: "Review on en-dash-consulting/n-dx#1221: comment 4957566100 (must fix; `server-teardown-children.test.ts:151`, `tests/helpers/stand-in-liveness.ts` 72–74): `killSurvivors()` SIGKILLs the `pid` a client reports without validating it; an open socket does not prove the pid is the client's. Comment 4957561544 (should fix; `tests/fixtures/orphan-tree/report.mjs:18`): stand-ins exit only on a socket error, not on a clean EOF/close, so the leaf and the preload can outlive the worker. CodeQL alert 157 (`js/shell-command-injection-from-environment`, `tests/fixtures/orphan-tree/preload.mjs:58`): `sh -c` command with `process.execPath` arguments."
touches:
  - "8abe3c45-9434-4862-aeee-0f56f107d130"
priority: "high"
discoveredFrom: {"item":"2d583ada-c10b-40bc-a4bd-258014e0f85d"}
tags:
  - "test-hygiene"
  - "web"
  - "review-fix"
---

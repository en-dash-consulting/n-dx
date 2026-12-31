---
id: "af374c93-48ba-484e-b2dc-ae0c8aedd306"
type: "change"
title: "Prove a stopped sidecar is gone without relying on its process ID in two hub tests"
slug: "prove-a-stopped-sidecar-is-gone"
shortTitle: "Sidecar tests: prove the exit safely"
summary: "Two new tests could fail at random on Windows even when the product is right, because Windows may give a finished program's number to another program. The tests will check the exit in a way that cannot be confused, so a failure always means a real problem."
intent: "Problem: in packages/web/tests/integration/hub-sidecars.test.ts, two tests added by 78d2ea88c end with `expect(isPidAlive(pid)).toBe(false)`: \"never marks running a sidecar bound to %s while another server holds 127.0.0.1 on its port\" (0.0.0.0 and ::) and \"answers 503 saying so when a sidecar answers health 200 to a wrong secret, with one crash and no process left\". If Windows gives the freed pid to another process first, they fail although the hub is right.\n\nThe SIDECAR_EXITED record cannot be used: it is written from Node's \"exit\" event, and in these tests the hub ends the sidecar with a signal (killWithFallback; TerminateProcess on Windows), so the event never fires.\n\nFix, test file only: a lifeline connection.\n1. The test opens a TCP server on 127.0.0.1, port 0, and passes its port to the fixture in an environment variable (for example SIDECAR_LIFELINE). When it is set, the fixture connects at startup, in every mode, holds the socket until its process ends, and ignores errors on it. The fixture never closes it on purpose.\n2. The test waits for that connection before it lets the sidecar bind, or before it advances the clock, so the proof is known to belong to this sidecar.\n3. Where isPidAlive was asserted, assert instead that the connection has closed. The OS closes it when the process ends, however it ends; a reused pid cannot affect it. Wait for the close event with a bound well under the 30 s test timeout, so a sidecar left running fails the assertion with a clear message, not by timing out. Treat ECONNRESET as a close (Windows), and never count a connection that was never made as an exit.\n4. Close the lifeline server and its sockets in a finally or the suite's afterEach. One small helper used by both tests; drop the `pid` field from Squat if nothing uses it any more.\n\nMeasured on macOS: the socket closes within 2 ms of the exit after SIGTERM and after SIGKILL, with no exit record written, and stays open while the process runs.\n\nOut of scope: the older pid-only checks in this file (the revoked-sidecar, idle and shutdown tests), production code, and docs. No other assertion changes, no skips, no raised timeouts, no fixed sleeps. No changeset: only tests change."
acceptanceCriteria:
  - "The 0.0.0.0 and :: cases and the wrong-secret 503 case prove that this sidecar process is gone through a connection it held open, not through its pid"
  - "Each of those checks fails when the hub leaves the sidecar running"
  - "A sidecar that never opened the connection is not counted as gone"
  - "Every other assertion in the file is unchanged, with no skipped test and no raised timeout"
  - "Only packages/web/tests/integration/hub-sidecars.test.ts changes, besides the PRD"
touches:
  - "3a95f9ce-cc60-4ca1-a2f9-89cdbfc7f14d"
priority: "high"
discoveredFrom: {"item":"15ce17df-7d55-4561-9263-bbfa86d83471"}
tags:
  - "hub"
  - "sidecar"
  - "flaky-test"
source: "ndx-capture"
---

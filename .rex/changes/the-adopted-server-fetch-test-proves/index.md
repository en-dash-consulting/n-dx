---
id: "462e0355-194d-4630-b2e4-c32a29391f9b"
type: "change"
title: "The adopted-server fetch test proves the server exited through its own child handle, not its process ID"
slug: "the-adopted-server-fetch-test-proves"
shortTitle: "Check server exit by handle, not ID"
summary: "One new test could fail on Windows for no real reason if another program is given the stopped server's process ID. This makes the test watch the server process itself; nothing changes for users."
intent: "Test-only. In packages/web/tests/integration/hub-adopted-pid-guard.test.ts, the case \"is stopped, not forgotten, when it was adopted before that fetch\" (added in a0953b9b2) asserts `expect(isPidAlive(server.pid)).toBe(false)`. That proves only that the number is free: Windows can give it to another process before the assertion runs, and the test then fails although the hub is right. The review of PR #1271 raised the same problem.\n\nThe test spawned that server, so it holds the child handle. Assert the exit through it: let FetchingServer expose the child's exit (its exitCode or signalCode, or a promise of its \"exit\" event raced against a short limit, so a server left running fails the assertion rather than timing out the test). Allow for the exit event arriving just after stop() resolves.\n\nKeep the identity test, every other assertion and every other isPidAlive use in the file as they are. Change nothing under packages/web/src, and add no changeset. Prove that the case still fails when the server is left running. Never skip, weaken or delete a test, and never raise a timeout."
acceptanceCriteria:
  - "The case no longer decides from the process ID that the server exited"
  - "The case fails at its exit assertion, not at the test timeout, when the hub leaves the server running"
  - "No other test or assertion changes, and nothing under packages/web/src changes"
touches:
  - "f95ede7e-3b79-4370-9c8b-0174c83ead4c"
priority: "high"
discoveredFrom: {"item":"e29b4486-bc43-43ea-9048-27269e6b8991"}
tags:
  - "hub"
  - "windows"
  - "flaky-test"
source: "ndx-capture"
---

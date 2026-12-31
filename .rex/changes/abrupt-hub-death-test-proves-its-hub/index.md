---
id: "8e4284e1-e350-4236-a2fc-8659b11cf835"
type: "change"
title: "Abrupt hub death test proves its hub before killing it and rejects malformed start times"
slug: "abrupt-hub-death-test-proves-its-hub"
shortTitle: "Hub death test: prove the hub before the kill"
summary: "One test stops a program by its process ID after a slow lookup, so on Windows it could stop an unrelated program that was given the same ID. The test will confirm it has the right program first, and will also reject malformed start times; nothing changes for users."
intent: "Test-only. Fixes both review comments on PR #1303 (discussion_r5112772034 and discussion_r5112772044). Change only tests/e2e/extension-fixture.test.js. Change no product code, no fixture file and no helper (tests/e2e/hub-teardown.js, process-exit-wait.js, e2e-helpers.js). Line numbers as of 4d84d0013.\n\n1. Line 610, \"exits its sidecar after an abrupt hub death and restarts without an orphan\". `await recordProcess(oldHub.pid)` sits between reading hub.pid and `process.kill(oldHub.pid, \"SIGKILL\")`. On Windows that lookup can take five seconds. If the hub exits meanwhile and its ID is reused, the test kills an unrelated process. Reproduced with a signal spy.\nFix: keep reading hub.pid, recordProcess and hubStartedAt(oldHub) where they are. After them, call `await proveSuiteHub(home, port)` (exported by tests/e2e/hub-teardown.js; add it to the existing import). Then, synchronously, require that `owned` is true and that `record` has the same pid and startedAt as oldHub, and call process.kill on the very next statement. If either requirement fails, the test fails without signalling. The failure message should include the proof's `problem`. Nothing awaited or slow may stand between the proof's answer and the kill. Say why in a short comment.\n\n2. Line 276, hubStartedAt(). Date.parse accepts impossible dates such as 2026-02-30T10:00:00.000Z, and one instant written two ways counts as a restart. The hub writes `new Date().toISOString()` (packages/web/src/hub/hub.ts).\nFix: require the value to be a string whose parsed date converts back to exactly the same text with toISOString(). toISOString() throws on an invalid date, so check that the date is valid first and keep a readable failure message for a missing, unparsable or non-canonical value.\n\nEvery other assertion and every time limit stays. Never skip, weaken or delete a test.\n\nRoot tests belong to no package, so no changeset is needed."
acceptanceCriteria:
  - "The abrupt hub death test sends SIGKILL only after proveSuiteHub reports the hub as owned with the same pid and startedAt that were read from hub.pid before the identity lookup"
  - "No await and no slow call stands between the proof's answer and the kill"
  - "When the hub has exited or been replaced during the lookup, the test fails and sends no signal"
  - "hubStartedAt rejects a missing value, an unparsable value, 2026-02-30T10:00:00.000Z and 2026-12-31T21:00:00Z with a readable message, and accepts a value written by toISOString()"
  - "Only tests/e2e/extension-fixture.test.js and PRD files change; every other assertion and time limit stays and no test is skipped"
  - "extension-fixture, cli-start-hub, the hub teardown tests, cli-dev and scheduler-startup pass outside the sandbox"
touches:
  - "3181cbc2-b8b7-45cf-98cc-abccadfe7352"
priority: "high"
discoveredFrom: {"item":"412a00d1-879d-4484-9ed7-52d7ec07797e"}
tags:
  - "windows"
  - "ci"
  - "flaky-test"
  - "hub"
source: "ndx-capture"
---

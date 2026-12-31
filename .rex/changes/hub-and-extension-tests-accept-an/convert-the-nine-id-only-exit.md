---
id: "08b7f71b-ff48-40a0-9eb3-69e45467b7db"
type: "task"
title: "Convert the nine ID-only exit assertions to the identity-aware wait"
slug: "convert-the-nine-id-only-exit"
summary: "Makes nine checks in two test files recognise when a process ID now belongs to a different process, so they stop failing at random on Windows."
description: "Test-only. Change only tests/e2e/cli-start-hub.test.js and tests/e2e/extension-fixture.test.js. Change no product code.\n\nUse recordProcess(pid) and waitForRecordedExit(record, timeoutMs) from tests/e2e/process-exit-wait.js as they are. tests/e2e/cli-start-hub-auth-mode.test.js shows the pattern. Do not write a second helper or identity reader, and do not edit process-exit-wait.js or e2e-helpers.js.\n\nFor each place, record the process straight after its ID is read, before anything that could end it. Line numbers are as of d19addace:\n\ncli-start-hub.test.js\n- 346, \"stop in the last worktree unregisters the project...\": hub. Record after the health response, before the DELETE of beta-app. 20 s.\n\nextension-fixture.test.js\n- 488, \"restarts a crashed sidecar on the next request\": record before GET /x/fixture/die. 15 s.\n- 500, \"stops it on POST /api/hub/extensions/:name/stop...\": record before the stop POST. 15 s.\n- 517, \"answers 404 with the reason for an unknown or disabled name...\": record before `extensions disable`. 15 s.\n- 537, \"stops a removed user extension before purging...\": record before `extensions remove --purge`. 15 s.\n- 571, \"revokes a running sidecar when its manifest version changes\": record before package.json is written. 15 s.\n- 584 and 585, \"exits its sidecar after an abrupt hub death...\": record the sidecar straight after echo() and the hub straight after hub.pid is read, both before the SIGKILL. 15 s each.\n- 606, \"ndx hub stop stops the sidecar with the hub\": record before `hub stop`. 20 s.\n\nKeep every other assertion, including those comparing the old and new pid (such as `expect(after).not.toBe(before)`), and every time limit as it is. Remove the waitForPidExit import from a file only when nothing there uses it. Never skip, weaken or delete a test, and never raise a timeout.\n\nRoot tests belong to no package, so no changeset is needed."
acceptanceCriteria:
  - "The one hub exit assertion in cli-start-hub.test.js and the eight exit assertions in extension-fixture.test.js use waitForRecordedExit on a record made by recordProcess"
  - "Each record is made straight after the process ID is read and before the action that ends the process"
  - "Every time limit is unchanged (20 s for the hub exit in cli-start-hub.test.js and the sidecar exit after hub stop, 15 s for the other seven), every other assertion stays, and no test is skipped or removed"
  - "No second exit-wait helper or identity reader is added, and tests/e2e/process-exit-wait.js and tests/e2e/e2e-helpers.js do not change"
  - "cli-start-hub.test.js, extension-fixture.test.js, process-exit-wait.test.js and cli-dev.test.js under tests/e2e/, and tests/integration/scheduler-startup.test.js, pass outside the sandbox"
priority: "medium"
tags:
  - "windows"
  - "ci"
  - "flaky-test"
  - "hub"
source: "ndx-capture"
---

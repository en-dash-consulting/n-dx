---
id: "9f25ea9b-0627-4c7e-9820-c14629970544"
type: "change"
title: "Hub and extension tests accept an exited process whose ID was reused"
slug: "hub-and-extension-tests-accept-an"
shortTitle: "Hub and extension tests: tolerate reused process IDs"
summary: "Two more test files can fail unrelated pull requests on Windows because they mistake a new process for the old one they are waiting on. This gives them the same fix the first test already has; nothing changes for users."
intent: "Test-only follow-up to 04e62888-f759-4e29-920a-f77bb0b30aca (PR #1271), which left these two files out because PR #1265 was editing them. Both PRs are now merged.\n\nwaitForPidExit (tests/e2e/e2e-helpers.js) proves only that a process ID is in use. When the system gives an exited process's ID to a new process, an assertion that the old one exited fails at its deadline. Nine such assertions remain: one in tests/e2e/cli-start-hub.test.js and eight in tests/e2e/extension-fixture.test.js. Convert them to the existing identity-aware wait in tests/e2e/process-exit-wait.js.\n\nOut of scope: tests/e2e/cli-start-auth-token.test.js, every other test file, and all product code."
acceptanceCriteria:
  - "No assertion in tests/e2e/cli-start-hub.test.js or tests/e2e/extension-fixture.test.js decides that a process exited from its ID alone"
  - "Only those two test files change, apart from PRD files"
touches:
  - "3181cbc2-b8b7-45cf-98cc-abccadfe7352"
priority: "medium"
discoveredFrom: {"item":"04e62888-f759-4e29-920a-f77bb0b30aca"}
tags:
  - "windows"
  - "ci"
  - "flaky-test"
  - "hub"
source: "ndx-capture"
---

---
id: "412a00d1-879d-4484-9ed7-52d7ec07797e"
type: "change"
title: "Extension restart tests prove a new process without comparing process IDs"
slug: "extension-restart-tests-prove-a-new"
shortTitle: "Extension restart tests: stop comparing process IDs"
summary: "Four checks in one test expect a restarted program to get a different process ID, but Windows can hand back the old one, so the test could fail although the restart worked. The checks will use a value unique to each start instead; nothing changes for users."
intent: "Test-only follow-up to 9f25ea9b-0627-4c7e-9820-c14629970544. Change only tests/e2e/extension-fixture.test.js. Change no product code, no fixture file, no helper (tests/e2e/process-exit-wait.js, tests/e2e/e2e-helpers.js) and not packages/web/src/hub/process-identity.ts.\n\nProblem: four checks expect the restarted process to have a different process ID from the old one. The system can give the new process the ID that was just freed, and the check then fails although the restart worked. Line numbers as of 803c27f20:\n- 492, \"restarts a crashed sidecar on the next request\": expect(after).not.toBe(before)\n- 508, \"stops it on POST /api/hub/extensions/:name/stop...\": expect((await echo()).pid).not.toBe(running)\n- 604, \"exits its sidecar after an abrupt hub death...\": expect(readJson(join(home, \"hub.pid\")).pid).not.toBe(hubPid)\n- 605, same test: expect((await echo()).pid).not.toBe(sidecar)\n\nFix: compare a value unique to each start, which the answering process reports itself.\n1. Sidecar (492, 508, 605): the hub makes a new random NDX_SIDECAR_SECRET (32 bytes, hex) for every launch (packages/web/src/hub/sidecars.ts), and the fixture sidecar echoes its own environment, so echo() returns it as body.env.NDX_SIDECAR_SECRET. It cannot change while the process lives. Keep the value from the echo made before the sidecar ends, and require the later echo to carry a different one. Use body.env, the process's own value, not the request header.\n2. Hub (604): GET /api/hub/health returns pid and startedAt of the hub that answers, and hub.pid holds the same two. Keep hub.pid's startedAt from before the SIGKILL. Afterwards require that the answering hub's startedAt differs from it, and that hub.pid names the answering hub (same pid and startedAt).\n3. A missing value must fail, never pass: check that each secret matches /^[0-9a-f]{64}$/ and each startedAt is a valid date string before comparing. A small local helper in the test file is fine if it avoids repetition.\n4. Give each comparison a failure message that says the old process is still answering.\n\nDo not use process identity here: it is not needed, and it can be unreadable. Leave the nine waitForRecordedExit checks, every other assertion and every time limit as they are. Never skip, weaken or delete a test.\n\nRoot tests belong to no package, so no changeset is needed."
acceptanceCriteria:
  - "No assertion in tests/e2e/extension-fixture.test.js requires a restarted process to have a different process ID from the old one"
  - "After a crash, a stop and an abrupt hub death, the test requires the answering sidecar to report a different launch secret from the one before"
  - "After an abrupt hub death, the test requires the answering hub's startedAt to differ from the old hub's, and hub.pid to name the answering hub"
  - "A missing or malformed secret or startedAt fails the test instead of passing it"
  - "Each of the four checks fails when the value it reads is the one from the old process"
  - "Only tests/e2e/extension-fixture.test.js and PRD files change; every other assertion and time limit stays and no test is skipped"
  - "tests/e2e/extension-fixture.test.js, tests/e2e/cli-dev.test.js and tests/integration/scheduler-startup.test.js pass outside the sandbox"
touches:
  - "3181cbc2-b8b7-45cf-98cc-abccadfe7352"
priority: "medium"
discoveredFrom: {"item":"9f25ea9b-0627-4c7e-9820-c14629970544"}
tags:
  - "windows"
  - "ci"
  - "flaky-test"
  - "hub"
source: "ndx-capture"
---

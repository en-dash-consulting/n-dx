---
id: "04e62888-f759-4e29-920a-f77bb0b30aca"
type: "change"
title: "Hub auth-mode test accepts a replaced hub whose process ID was reused"
slug: "hub-auth-mode-test-accepts-a-replaced"
shortTitle: "Hub auth-mode test: tolerate a reused process ID"
summary: "A Windows test sometimes fails unrelated pull requests because it mistakes a new process for the old hub it is waiting on. This makes the test recognise the difference; nothing changes for users."
intent: "Test-only. Change no product code.\n\nFailure: CI run 52597207461, job 162753524149 (Windows), tests/e2e/cli-start-hub-auth-mode.test.js line 135, \"an open hub is replaced by a token hub for a command that wants the token, keeping its projects\": expect(await waitForPidExit(openPid, 15_000)).toBe(true) got false.\n\nCause: waitForPidExit (tests/e2e/e2e-helpers.js) polls process.kill(pid, 0), which proves only that the number is in use. The old hub had exited and Windows gave its number to another process. Evidence: the test took 27.8 s, 15 s of it this wait, while a hub that really survived would have held `ndx start` in the 30 s kill path (measured 30,005 ms on the win32 path with a fake signaller). Reproduced: the helper returns false for any live unrelated pid. Inferred, not reproduced: the reuse itself on Windows.\n\nFix:\n1. Add a new helper file under tests/e2e/ (do not edit e2e-helpers.js: PR #1265 edits it). It records a pid together with its process identity while the process runs, and later waits until that process is gone: the pid is not in use, or it is in use and its identity reads as a different, non-null value. Reuse readProcessIdentity from packages/web/dist/hub/process-identity.js; root tests already import from packages/web/dist. Do not write a second identity reader.\n2. An identity that cannot be read (null), at recording or while waiting, is never proof of exit: keep polling and report false at the deadline, as today. The identity read spawns PowerShell on Windows, so read it only while the pid is still in use, and keep the wait inside the caller's timeout.\n3. In cli-start-hub-auth-mode.test.js, record the old hub right after its pid is read and use the new wait at all three places that assert the replaced hub exited (lines 135, 168 and 199 on ffd59e887). Leave the afterAll and every other assertion unchanged.\n4. Test the helper directly, with real child processes started and stopped by the test.\n\nOut of scope: the same assertion in cli-start-hub.test.js and extension-fixture.test.js, which PR #1265 edits; git-preflight.test.js. Never skip, weaken or delete a test, and never raise a timeout."
acceptanceCriteria:
  - "A test passes when the recorded pid is in use by a live process whose identity differs from the recorded one, and that test fails when the wait checks only whether the pid is in use"
  - "A test shows the wait still reports false for the original process while it is alive, and true once it has exited"
  - "A test shows an identity that cannot be read is not treated as an exit while the pid is in use"
  - "All three checks in cli-start-hub-auth-mode.test.js that the replaced hub exited use the new wait, each still with a 15 s limit, and no other assertion in the file changes"
  - "No file under any src/ directory, tests/e2e/e2e-helpers.js or tests/unit/git-preflight.test.js changes"
touches:
  - "3181cbc2-b8b7-45cf-98cc-abccadfe7352"
priority: "high"
tags:
  - "windows"
  - "ci"
  - "flaky-test"
  - "hub"
source: "ndx-capture"
---

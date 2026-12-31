---
id: "503085cf-db60-4012-a0d7-34023f1c00ee"
type: "task"
title: "Stop four more tests from killing a process by its old ID"
slug: "stop-four-more-tests-from-killing-a"
shortTitle: "Stop four tests killing by old process ID"
summary: "Four more tests can stop the wrong program while tidying up, because the system may have given the old program's number to a new one. Fixing them removes another source of random failures on Windows."
description: "Found while reviewing 03aca164-2430-4a46-a262-c23d611d9e5c (commit d1c451fb7), which explains the hazard: Windows reuses a freed PID within seconds, so a signal sent to a recorded PID after its process has gone can kill a parallel test's process. That task listed the places to check and missed these:\n\n1. packages/sourcevision/tests/e2e/cli-serve.test.ts, afterEach: the 3 s fallback timer is never cleared, so it sends SIGKILL to proc.pid 3 s after every normal close. Clear it once the process has closed, and signal only while the ChildProcess handle's exit is unseen.\n2. tests/e2e/extension-fixture.test.js, afterAll: signals recorded sidecar and project-server PIDs after \"the hub has usually stopped by now\", when those processes have usually gone too.\n3. tests/e2e/cli-mcp-shim.test.js, afterAll: stops the hub first and then signals the project servers' PIDs, which may have gone with it.\n4. tests/e2e/cli-start-hub.test.js, afterAll: the same order as cli-mcp-shim.\n\nFor 2 to 4, stop things the way the product does where that works (`ndx hub stop`, against the suite's own NDX_HOME), then wait for the recorded PIDs to exit without signalling them. If something is still there after the wait, establish that it is ours before signalling: for example the project server answers on its recorded port with the expected PID, or it is still listed by the hub. Otherwise report it and do not signal. The temp directories must still be removable on Windows afterwards. Keep the time these teardowns take on a passing run about the same.\n\nLeave cli-start, cli-web, cli-start-auth-token, hub-daemon, hub-adopted-pid-guard and cli-ci-child-cleanup alone: they signal a process the test has just seen running. Read them to confirm that, and say so in the commit message if one is not.\n\nAlso correct the last comment paragraph in tests/helpers/stop-file.js: it says a package's tests do not reach into the root test tree, but llm-client's credential-store-writers test imports tests/hermetic-harness.mjs. Say only that the two are kept in step.\n\nTests only; no source under packages/*/src changes."
acceptanceCriteria:
  - "cli-serve sends no signal once its server has closed"
  - "extension-fixture, cli-mcp-shim and cli-start-hub never signal a recorded PID without first establishing that it is still the process they started"
  - "A hub or project server left running by a failed test is still stopped or reported"
  - "The commit message names each file changed, and each one read and left alone with the reason"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---

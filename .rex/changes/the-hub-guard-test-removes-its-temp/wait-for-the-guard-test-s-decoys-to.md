---
id: "7bb036ba-2b0f-44b2-8fc2-86ec1083c9cf"
type: "task"
title: "Wait for the guard test's decoys to exit before removing their scratch directories"
slug: "wait-for-the-guard-test-s-decoys-to"
summary: "Makes the hub safety test wait for its helper processes to end before it deletes their folders, so it passes on Windows."
description: "In packages/web/tests/integration/hub-adopted-pid-guard.test.ts, the cleanup that decoyIn() registers sends SIGKILL and returns at once; the scratchDir() cleanup popped next calls rmSync on the decoy's working directory, which Windows refuses with EBUSY while the process is still exiting (CI run 49990419562, Tests (Windows, web), ten cases at line 165). Fix only the test's cleanup: make the decoy cleanup wait for the child's exit event after killing it (resolve at once when it has already exited), and give the scratchDir() rmSync the repository's usual Windows retry options (maxRetries with a short retryDelay, as other test files do). Check the other cleanups in the file for the same pattern, for example the handover test's safety-net kill loop for the serve stand-ins, which also run with their cwd in a scratch directory, and make them wait for exit too. Do not change any assertion, raise any timeout, skip anything on Windows, or touch packages/web/src. On macOS, prove the cleanup now waits: a test or a temporary probe showing the decoy has exited before its directory is removed. Known failure, not yours: hub-admission.test.ts 'states its admission state on a proxied GET /api/live' fails on hosts with 32 GiB of RAM or more."
acceptanceCriteria:
  - "Every cleanup in hub-adopted-pid-guard.test.ts that kills a process it spawned waits for that process to exit before the scratch directory holding its cwd is removed."
  - "scratchDir() removal uses the repository's Windows retry options."
  - "No assertion, timeout, skip or packages/web/src file changes; the guard file passes 3 runs in a row on macOS."
priority: "high"
---

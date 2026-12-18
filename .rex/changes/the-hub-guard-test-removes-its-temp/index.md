---
id: "4540cc8a-45b4-4fb3-8413-87a109e5e65a"
type: "change"
title: "The hub guard test removes its temp directories only after its decoy processes have exited, so it passes on Windows"
slug: "the-hub-guard-test-removes-its-temp"
shortTitle: "Hub guard test: wait for decoys before temp cleanup"
summary: "Fixes the new hub safety test's clean-up so it waits for its helper processes to end before deleting their folders, which Windows refuses while a process is still using them."
intent: "CI run 49990419562 (PR #1223, head 4ae92543d) failed \"Tests (Windows, web)\" in packages/web/tests/integration/hub-adopted-pid-guard.test.ts:165 with `EBUSY: resource busy or locked, rmdir ...\\Temp\\hub-pid-guard-repo-*` (and hub-pid-guard-other-*, hub-pid-identity-a-*/-b-*) across ten cases; #1227's run 49990412574 failed the same way. Cause: every failing case spawns a decoy whose cwd is the scratch directory. The decoy's cleanup sends SIGKILL without waiting for the exit, and the next cleanup (popped right after, LIFO) calls rmSync on the directory; on Windows a live process's working directory cannot be removed, so rmdir fails with EBUSY. The throw stops the afterEach loop, so the leftover cleanups fail in the following test too (\"reads none for a process that has exited\" names a previous test's directory). Not a product leak: the processes are the test's own decoys. The earlier Windows web run on this file (49980752251) was cancelled, so this is the first Windows run of it. Scope: that test file only."
acceptanceCriteria:
  - "hub-adopted-pid-guard.test.ts removes no scratch directory while a process it spawned may still have its working directory there."
  - "The test's assertions, timeouts and platform coverage are unchanged."
touches:
  - "f95ede7e-3b79-4370-9c8b-0174c83ead4c"
priority: "high"
discoveredFrom: {"item":"7498a9fa-914e-478c-90a8-74cbc0e1557c"}
tags:
  - "hub"
  - "windows"
  - "ci-flake"
  - "test-cleanup"
source: "CI run 49990419562"
---

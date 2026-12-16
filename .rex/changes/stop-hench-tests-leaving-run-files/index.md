---
id: "3528b820-6865-4a5f-8949-e557b46f97c6"
type: "change"
title: "Stop hench tests leaving run files open for the garbage collector (Node 26)"
slug: "stop-hench-tests-leaving-run-files"
shortTitle: "Fix hench test file-handle leak on Node 26"
summary: "On Node 26 the hench test suite sometimes fails after every test passes, because a few tests leave files open that Node now refuses to close silently. This makes those tests close what they open, so the suite passes every time."
intent: "Node 26 turned \"A FileHandle object was closed during garbage collection\" (ERR_INVALID_STATE) into an error, so `pnpm --filter @n-dx/hench test` sometimes exits 1 with every test passing. `initRunRecord` opens the run's events file and, given a `projectDir`, its run log; only `finalizeRun` or the next `initRunRecord` closes them. Five hench test files start runs and never end the last one, so the garbage collector closes those files later and Vitest blames whichever test is running then.\n\nThe fix already exists as task fb31b30e in PR 2 of the test stack (commits c5beb0856 and 304990c29). This change brings it to main on its own so main's suite stops failing before that stack merges. The log-fallback mock leak that PR 2 also fixed is already fixed on main by 11fe9a74b."
touches:
  - "982f45e5-cb5f-41be-84a3-3736378247c9"
priority: "high"
tags:
  - "hench"
  - "tests"
  - "node26"
---

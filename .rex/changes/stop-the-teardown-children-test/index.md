---
id: "2900aed9-dcb5-42c2-a7b7-3da289c89d0e"
type: "change"
title: "Stop the teardown-children test leaving sv analyze running after the suite"
slug: "stop-the-teardown-children-test"
shortTitle: "Teardown-children test leaves `sv analyze` running"
summary: "One dashboard shutdown test leaves a background analysis process running every time it runs, and these pile up across a day of test runs and take memory. This makes the test clean up after itself and fail if it ever leaks again."
intent: "`packages/web/tests/integration/server-teardown-children.test.ts` (case \"a full sv analyze started through POST /api/commands/sv-analyze, on SIGKILL\") leaves one `node packages/sourcevision/dist/cli/index.js analyze --full <tmpdir>` process reparented to PID 1 on every run (reproduced 4/4, on main 83abd34fa and on fix/small-fixes-combined 416c747d5). A day of suite runs across worktrees left 32.\n\nCause: the fixture `packages/web/tests/fixtures/orphan-tree/preload.mjs` holds the real analyze open by replacing `process.exit` with a no-op. When the server is SIGKILLed, analyze's `watchParentProcess` watchdog runs `terminateOwnTree()`, which kills the shell-started leaf (all the test checks) and then sends SIGTERM to itself. analyze's one-shot stop handler (`installStopHandlers` in `packages/sourcevision/src/cli/commands/analyze.ts`) catches it and calls `process.exit(143)`, which the preload swallowed, so the process idles forever. The test's afterEach kills only leaf pids. The product works; only the fixture is wrong."
touches:
  - "8abe3c45-9434-4862-aeee-0f56f107d130"
priority: "high"
tags:
  - "test-hygiene"
  - "web"
  - "process-tree"
---

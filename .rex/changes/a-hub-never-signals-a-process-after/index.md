---
id: "dda4cecc-30de-4e55-8d14-d9faf97c8567"
type: "change"
title: "A hub never signals a process after close, never its own pid, and only a pid it can still identify"
slug: "a-hub-never-signals-a-process-after"
shortTitle: "Hub signal guards: post-close, self-pid and unverified pids"
summary: "The dashboard hub could stop the wrong program: after it was shut down, or when a server it had adopted died and its process number was reused. This stops the hub from signalling anything it cannot prove is still its server, which also fixes an intermittent CI failure where a test's hub killed its own test runner."
intent: "Main CI run 49965754009 (job 154011655667, main at 62ceeb3ba) failed `Tests (Linux, web)`. Every test passed, but Vitest reported \"Worker exited unexpectedly with signal SIGTERM ... while running test file packages/web/tests/integration/hub-tracker-sync.test.ts\". The test's own in-process hub sent that SIGTERM to its own Vitest worker.\n\nHow it happens:\n- packages/web/tests/integration/hub-tracker-sync.test.ts records `pid: process.pid` (the Vitest worker) for its adopted \"on\" and \"off\" projects. hub-admission, hub-hold-live-work, hub-admission-auth and hub-update-handover record it as well.\n- packages/web/src/hub/children.ts `ProjectSupervisor.healthCheck()`: a failed probe marks the project unreachable and calls `stopNow()`. An adopted record has no child handle, so `stopNow()` calls `stopForeignPid(record.pid)`: SIGTERM, then SIGKILL after the grace period. The only check on the target is `isPidAlive` (kill 0): no start time, no parentage, no command, no self-pid guard. `attach({ adopt: false })` reaches the same path.\n- packages/web/src/hub/hub.ts `startHub().close()` clears the health interval but neither cancels nor awaits a supervisor tick already in flight. A tick in flight at close can therefore still kill, and then respawn through `spawnAndWait()`, after `close()` has resolved.\n- hub-tracker-sync's afterEach closes the hub (stopChildren: false) and then closes the child servers. A probe in flight on an idle keep-alive socket fails, and the closed hub SIGTERMs process.pid. The file runs in web:shared (isolate: false), so it reports as passed and the worker dies just after.\n- Repro, run against the built hub: a `sleep` decoy as the recorded pid, the probe in flight at close. \"hub closed; decoy alive: true\", then \"killed by: SIGTERM\", in 3 of 3 runs. The script is main-ci-sigterm-hub-repro.mjs in the session notes folder.\n- The production exposure is the same path. If an adopted server dies and its pid is reused within a health interval, the hub SIGTERMs, then SIGKILLs, an unrelated process.\n\nScope: packages/web/src/hub/children.ts and hub.ts (registry.ts only if an identity helper belongs there), plus hub tests. Out of scope: packages/web/tests/integration/server-teardown-children.test.ts and tests/helpers/stand-in-liveness.ts, which #1221 changes. Do not touch them. Never skip, weaken or delete a test, and never raise a timeout. Cross-package imports go through the gateways (web imports llm-client through its existing paths only)."
acceptanceCriteria:
  - "After the hub's close() resolves, no supervisor signals any process or spawns a server: a health tick or attach in flight at close is cancelled or awaited, and close() does not resolve while one is still able to signal."
  - "The hub never signals its own process (process.pid) through the foreign-pid stop path, whatever a registry record says."
  - "Before signalling a pid it did not spawn, the hub confirms the pid is still the process it adopted (for example a process start time recorded at adoption and compared again before the signal). When it cannot confirm, it forgets the pid and does not signal it."
  - "A fail-first integration test in packages/web/tests: a decoy process the test spawns is recorded as an adopted project's pid, and a health probe that fails while in flight at hub close (or after the decoy's identity has changed) leaves the decoy alive. The test fails on the current code and passes with the fix."
  - "Existing hub tests keep their assertions. Any test that records process.pid as an adopted pid stays correct, and none can be signalled by its hub."
  - "A patch changeset for @n-dx/web written per .claude/skills/ndx-release-notes/SKILL.md. tests/e2e/cli-dev.test.js and tests/integration/scheduler-startup.test.js pass."
touches:
  - "f95ede7e-3b79-4370-9c8b-0174c83ead4c"
priority: "high"
tags:
  - "hub"
  - "process-lifecycle"
  - "ci-flake"
  - "safety"
source: "main CI run 49965754009 diagnosis"
---

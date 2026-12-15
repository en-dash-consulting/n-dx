---
id: "0083c82a-8768-48ac-8374-8171d8ff8dd7"
type: "task"
title: "Enforce the unit-tier contract at runtime with an offender register"
slug: "enforce-the-unit-tier-contract-at"
shortTitle: "Unit-tier guard and offender register"
summary: "Makes \"unit test\" mean what the project's own rules say: no spawned programs, servers, network or waiting on real time, so a failing unit test points at one piece of logic."
description: "Add a unit-tier setup (through the existing `child_process` alias seam and the `isolationProjects` project split) that throws on process spawn, socket listen, network calls and real sleeps, with a message telling the author to move the test to integration. Temp-directory file access stays allowed. Existing offenders (about 176 files by pattern matching before the server tests moved; verify with the runtime guard) go on a register with a policy test, in the style of `tests/wall-clock-assertion-inventory.md`. Unit tests that need a spawned `git` move too. Report-only: list unit test files that execute more than a set number of source files.\n\nThe web tests/unit/server files that open a real listener were already moved to tests/integration/server by task 4915decd; do not move them again and do not edit the skip lists.\n\nConstraints:\n- Do not edit tests/unit/hub/new-project-route, tests/unit/hub/oauth-callback or tests/unit/request-security* in packages/web, nor packages/web/tests/helpers/server-route-test-support.ts and fake-mcp-http-server.ts. Another branch edits them. If one of those tests offends, put it on the register.\n- The register lists files that really break the contract. Do not add a test only because it fails in hench's sandbox (the cli-init, cli-init-readme, cli-config, cli-auth and codex-integration e2e files do). Do include the llm-client unit test that runs a live sandbox.\n- If the register is compared with a static test inventory, only entries whose `mocked` is exactly `false` count as offences; absent means unknown.\n- The guard and its policy test must work on Ubuntu, macOS and Windows.\n- Ordinary test runs must not get noticeably slower. Do not edit `.github/workflows/**` and do not raise any job, gate or test timeout. Do not skip, weaken or delete a test.\n\nRequired tests: tests/e2e/cli-dev.test.js and tests/integration/scheduler-startup.test.js, plus tests/e2e/architecture-policy.test.js and domain-isolation.test.js. Known failures you do not own: tests/unit/git-preflight.test.js, packages/hench/tests/integration/rollback.test.ts (.env), and an intermittent hench unhandled ERR_INVALID_STATE FileHandle error. Run tests in the foreground and commit before you finish."
acceptanceCriteria:
  - "A new unit-tier test that spawns a process, listens on a socket, calls the network or awaits a real sleep fails with a message naming the rule"
  - "A unit-tier test that reads and writes under a temp directory it created passes"
  - "Every exempt file is on the register and a policy test fails on an unregistered offender or a stale entry"
  - "The suite passes on Ubuntu, macOS and Windows CI after the move"
  - "A report lists unit test files that execute more source files than the stated limit, without failing the run"
priority: "medium"
source: "ndx-capture"
blockedBy:
  - "4915decd-e0c0-476d-91d6-6414cf2895ab"
---

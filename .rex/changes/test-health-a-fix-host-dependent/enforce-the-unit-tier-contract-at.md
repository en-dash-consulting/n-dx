---
id: "0083c82a-8768-48ac-8374-8171d8ff8dd7"
type: "task"
title: "Enforce the unit-tier contract at runtime with an offender register, and move web unit/server tests to integration"
slug: "enforce-the-unit-tier-contract-at"
shortTitle: "Unit-tier offender register; move web unit/server tests to integration"
summary: "Makes \"unit test\" mean what the project's own rules say: no spawned programs, servers, network or waiting on real time, so a failing unit test points at one piece of logic."
description: "Add a unit-tier setup (through the existing `child_process` alias seam and the `isolationProjects` project split) that throws on process spawn, socket listen, network calls and real sleeps, with a message telling the author to move the test to integration. Temp-directory file access stays allowed. Existing offenders (about 176 files by pattern matching; verify with the runtime guard) go on a register with a policy test, in the style of `tests/wall-clock-assertion-inventory.md`. Move web `tests/unit/server` files that start a real HTTP server to `tests/integration` with `git mv`; check `run-vitest-bind-aware.mjs` excludes and the isolation scan still select them. Unit tests that need a spawned `git` move too. Report-only: list unit test files that execute more than a set number of source files."
acceptanceCriteria:
  - "A new unit-tier test that spawns a process, listens on a socket, calls the network or awaits a real sleep fails with a message naming the rule"
  - "A unit-tier test that reads and writes under a temp directory it created passes"
  - "Every exempt file is on the register and a policy test fails on an unregistered offender or a stale entry"
  - "Web unit/server tests that start a real HTTP server run from tests/integration, and the bind-aware runner still excludes them when loopback binding is unavailable"
  - "The suite passes on Ubuntu, macOS and Windows CI after the move"
  - "A report lists unit test files that execute more source files than the stated limit, without failing the run"
priority: "medium"
source: "ndx-capture"
---

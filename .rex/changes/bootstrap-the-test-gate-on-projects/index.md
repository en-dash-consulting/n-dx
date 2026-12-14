---
id: "7ba8f114-adbd-443d-8c83-115cda930051"
type: "change"
title: "Bootstrap the test gate on projects with no test command: skip it on the first run and build a test suite, then recommend a follow-up item"
slug: "bootstrap-the-test-gate-on-projects"
summary: "On a brand-new project with no tests, autonomous runs currently fail at the final test check even when the work succeeded. The first run should get past that check and set up a test suite. If a later run still finds no tests, it should suggest a task to add them instead of only failing."
intent: "In autonomous mode (`--auto` / `--loop`), when the test command can't be resolved, `resolveTestCommand` (packages/hench/src/tools/test-command-resolver.ts) throws \"No test command configured and none could be auto-detected\", and the lifecycle (agent/lifecycle/shared.ts) marks the run failed with \"Test command resolution failed: …\". On an empty or greenfield project nothing can resolve until someone sets up a test runner, so every run fails. The first run should treat this as bootstrapping instead: skip the gate as if `--skip-test-gate` had been passed, and tell the agent in its brief to set up a minimal test suite (runner, a `test` script or `fullTestCommand`, and at least one test). Only the very first such item gets this default. Later runs that still can't resolve a test command keep today's gate behaviour, and the run result also recommends a new PRD item for setting up the test suite."
acceptanceCriteria:
  - "In autonomous mode, on a project that has no resolvable test command and no earlier bootstrap run, the run skips the test gate by default instead of failing. The run record shows the gate as skipped, with a reason that names the bootstrap."
  - "In that bootstrap case, the task brief tells the agent to create a minimal test suite: a test runner, a `test` script in package.json or a configured `fullTestCommand`, and at least one passing test."
  - "The bootstrap default applies only once per project: after the first bootstrap run, later runs do not skip the gate automatically."
  - "When a later autonomous run still hits \"No test command configured\", the run result includes a recommended PRD item to set up the project's test suite / test command, which the user can add as a new item to work on."
  - "Explicit configuration still wins: `fullTestCommand`, the `.n-dx.json` command, the `testGate.command` template, an auto-detected package.json script, `--skip-test-gate` and `--no-skip-test-gate` all behave as they do today. Interactive mode still prompts."
  - "Tests cover the first-run skip, the run after bootstrap (gate enforced, recommendation present) and the configured-command case (no change)."
amends: [{"target":"dde6d1c4-a1bd-4dfe-9af8-0ec057addf16","delta":"modified","summary":"Let the first autonomous run on a project with no test command skip the gate and bootstrap a test suite; later runs recommend a PRD item","proposed":"Before a hench run commits, it runs the project's whole test suite as a separate gate step. Any failing test blocks the commit, and an explicit opt-out flag is the only way past the gate, with one exception: on a project with no resolvable test command, the first autonomous run skips the gate and sets up a test suite. The gate prompts the user when the test command is unknown or cannot be run, and in autonomous mode a later run that finds no test command recommends a PRD item to set one up.","base":"24876a0fc3f4eb4d0f9b39344ee9d97d38a5b4e5ac71cabc2310937f7b09afab"}]
priority: "high"
tags:
  - "hench"
  - "test-gate"
  - "greenfield"
source: "ndx-capture"
---

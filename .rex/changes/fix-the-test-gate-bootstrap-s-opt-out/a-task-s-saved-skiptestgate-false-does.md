---
id: "1ab40701-c033-4e85-8a39-2c30d48d0789"
type: "task"
title: "A task's saved `skipTestGate: false` does not stop the test-gate bootstrap in the default config"
slug: "a-task-s-saved-skiptestgate-false-does"
shortTitle: "Test-gate bootstrap ignores saved `skipTestGate: false`"
summary: "The release note tells users to save a setting on a task to keep the test check mandatory on a project with no tests, but that setting is ignored in the default setup, so the run still skips the check and commits unchecked work."
description: "**Verdict: must-fix (severity high).** Found by /ndx-adversarial-review of feat/test-gate-bootstrap.\n\n**Failure scenario.** A project with no resolvable test command, a task with a saved `run.skipTestGate: false`, and the default hench config (no `hench.skipFullTestGate`). `ndx work --auto` still bootstraps: the gate is skipped, the brief tells the agent to build a test suite, and the work is committed ungated. The changeset's \"Action needed\" names exactly this saved setting as the way to keep the gate mandatory.\n\n**Evidence.** `packages/hench/src/cli/commands/run.ts:1790-1796` sets `gateForced` only when the resolved `skipTestGate` source is `cli-flag` or `task.run`. `packages/hench/src/cli/commands/run-settings.ts:989` reports `task.run` only when a saved `false` overrides an operator `true`. With the operator value already `false` (built-in default, or `hench.skipFullTestGate: false`), a saved `false` leaves the source as `built-in` / `hench.skipFullTestGate`, so `gateForced` is false. No test covers a saved `false` (`tests/integration/run-per-task-settings.test.ts` only covers `--no-skip-test-gate`).\n\n**Reachability.** `ndx work --auto|--loop|--epic-by-epic` → `runOne` → `planTestGateBootstrap`. The changeset itself directs users onto this path.\n\n**Solutions.**\n- (a, recommended) In `runOne`, also treat the task's own saved block as forcing: `selected.item.run?.skipTestGate === false` (alongside the `cli-flag` source). A few lines plus a test. Low risk.\n- (b) Make `resolveTaskRunSettings` always report `task.run` for a saved `false`. Wider: it changes the `--resolve` output and the \"changed settings\" line printed per task.\n\n**Decision (owner, 2026-12-15):** an explicit `hench.skipFullTestGate: false` in config (`.hench/config.json` or `.n-dx.json`) also counts as forcing the gate on, so it prevents a bootstrap too. Only an absent setting (the built-in default) leaves the bootstrap available. Detect \"explicitly configured\" from the config keys actually set (e.g. `settingsCtx.configuredHenchKeys` / the `hench.skipFullTestGate` source), not from the value alone, since the default is also `false`."
acceptanceCriteria:
  - "On a project with no test command, an autonomous run of a task that saved `run.skipTestGate: false` does not bootstrap when no `hench.skipFullTestGate` is configured: the gate is not skipped and the brief carries no bootstrap text."
  - "On a project with no test command, an autonomous run does not bootstrap when `hench.skipFullTestGate: false` is explicitly set in config; with the setting absent it still bootstraps."
  - "A test in tests/integration/run-per-task-settings.test.ts runs `cmdRun` with `auto` on a task whose saved block is `{ skipTestGate: false }` and default config, and asserts `skipFullTestGate` is false and `extraContext` lacks the bootstrap brief; it fails on the current code."
  - "A test runs `cmdRun` with `auto` and an explicit `hench.skipFullTestGate: false` in config, and asserts no bootstrap; it fails on the current code."
  - "The changeset and docs/packages/hench.md describe exactly the settings that prevent a bootstrap: `--no-skip-test-gate`, a task's saved `skipTestGate: false`, and an explicit `hench.skipFullTestGate: false`."
priority: "high"
tags:
  - "ndx-adversarial-review"
  - "severity:high"
  - "hench"
  - "test-gate"
source: "ndx-adversarial-review"
---

---
id: "75fe12bb-7553-4e92-8207-a72c3066ebff"
type: "task"
title: "Add a persistent-failure class and derive Test health B's smoke list from the command registry"
slug: "add-a-persistent-failure-class-and"
shortTitle: "Address the Codex review of the test-health plan"
summary: "Fixes two gaps a reviewer found in the test-health plan: a test that fails the same way twice had no category, and the list of commands needing an end-to-end check missed six commands. Both are plan edits only."
description: "Codex review of #1172 (two should-fix threads). (1) .rex/changes/measured-test-evidence-coverage-ingest/index.md: the criteria give every failure exactly one class (environment, starved, non-deterministic), but non-deterministic needs a passing rerun, so a failure that repeats on rerun has no class. Add a persistent class (fails again on rerun with the same assertion): it keeps the gate red and does not add to the test's flake count; add it to the classification order and give it a case where both runs fail on the same assertion. (2) .rex/changes/test-health-b-consolidate-near/index.md: the 17-command smoke backlog came from the review's trace-an.mjs (since removed; in git history at 01a68f53d), whose regex reads only unquoted keys in ORCHESTRATOR_HELP_DEFS and misses migrate-layout, install-sample, destroy-sample, self-heal, pair-programming and tree-diff (getOrchestratorCommands() in packages/core/help.js lists 52). Reword the criterion and description to take the backlog from getOrchestratorCommands(), reconcile the trace against it, and require coverage for every remaining gap. PRD edits only: no code, test or changeset."
acceptanceCriteria:
  - "The measured-evidence change's criteria define a persistent class for a failure that fails again on rerun, keep the gate red for it, exclude it from the flake count, place it in the classification order, and name a case where both runs fail on the same assertion"
  - "Test health B's smoke-test criterion takes its command list from getOrchestratorCommands() rather than the trace script's regex, and the six missing commands are covered by that wording"
  - "Only PRD files under .rex/changes change; no code, test or changeset"
priority: "high"
---

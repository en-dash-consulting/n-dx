---
id: "9dfc72f3-935e-4b19-b1a0-a39d1a04cb22"
type: "change"
title: "Test health B: consolidate near-duplicate tests and give every ndx command an end-to-end smoke test"
slug: "test-health-b-consolidate-near"
shortTitle: "Test health B: consolidate duplicates, fill e2e gaps"
summary: "Removes redundant tests that cover the same code as another test, and adds a basic end-to-end check for the commands that have none. The suite gets smaller and faster while catching more."
intent: "Second of two test-health changes for n-dx's own suite. Uses the overlap report and root coverage that Test health A adds.\n\nFindings this change acts on (December 2026 review):\n- 156 package test files (8%) have a covered-line set at least 90% identical to another file's. Examples: web `loader-polling`, `status-indicators-polling` and `usage-polling`; hench `run-record-loop-position` and `run-record-model-provenance`; hench `plain-move-many-paths` and `plain-move-scratch-cleanup`; rex `smart-add-duplicate-outcomes` and `smart-add-duplicate-selection`. Each pair checked was added by a separate task as a new file.\n- The command backlog comes from the help registry: `getOrchestratorCommands()` in packages/core/help.js lists 52 commands. The review's trace (docs/analysis/test-review-2026-12/trace-an.mjs) found 17 never invoked through `ndx` by a root e2e test: iso, graview, fix, health, report, verify, update, remove, reshape, reorganize, prune, next, readiness, reset, show, bicker, trust. Its regex reads only unquoted keys of `ORCHESTRATOR_HELP_DEFS`, so it never checked migrate-layout, install-sample, destroy-sample, self-heal, pair-programming or tree-diff. The first step is to reconcile the trace against the registry command by command, including which commands a package's own e2e tests cover; the backlog is every registry command still without coverage.\n- 26 of 129 files under tests/e2e execute no packages/core code; they are static policy checks filed under the e2e tier.\n- Largest uncovered areas: web `server/start.ts`, `routes-hench.ts` and the zones, graph, hench-runs, validation and task-audit views; core `config.js`, `cli.js`, `web.js`, `ci.js`.\n\nRules for consolidation: merge only where the overlap report and a read of both files agree the behaviours are the same or parametrisable; identical line coverage with different inputs is not a duplicate. Never delete an assertion to make a merge fit. Kept as its own change because consolidation produces a large diff that needs its own review."
acceptanceCriteria:
  - "Every pair the overlap report lists at 90% or more identical coverage is either merged into one file, or recorded with a one-line reason it stays separate"
  - "No assertion present before a merge is absent after it, shown by the merged file's test count and titles in the PR description"
  - "Package line coverage after consolidation is not lower than before it for any package"
  - "The command list is taken from `getOrchestratorCommands()` in packages/core/help.js, not from the trace script's regex, and the PR description reconciles the trace's 17 commands against it"
  - "Every command `getOrchestratorCommands()` returns, including migrate-layout, install-sample, destroy-sample, self-heal, pair-programming and tree-diff, is either invoked through `ndx` by a root e2e test that asserts on its exit code and output, or mapped to a named package-level e2e test that covers it"
  - "Static policy tests that execute no CLI code live in a tier directory of their own, and `run-all-tests.mjs` selection and TESTING.md name that tier"
  - "The count of test files with no unique covered line is reported before and after in the PR description"
amends: [{"target":"9c7d3403-b5ce-44a3-acd0-afee40fe17fb","delta":"added","summary":"Test health B: consolidate near-duplicate tests and give every ndx command an end-to-end smoke test","criteria":{"add":[{"id":"c1","text":"The overlap report lists no pair of test files with 90% or more identical coverage that lacks a recorded reason to stay separate."},{"id":"c2","text":"Every command in the help registry is exercised by an end-to-end test that asserts on its exit code and output."},{"id":"c3","text":"Static policy tests sit in a tier of their own, apart from end-to-end tests."}]},"proposed":"n-dx's own test suite holds no pair of test files that cover the same code for the same behaviour, and every registered ndx command is exercised by an end-to-end test.","under":"738f6000-aa94-41a0-86da-1d505e2674dd","title":"Test suite without redundant tests or untested commands","type":"capability"}]
priority: "medium"
tags:
  - "testing"
  - "test-health"
source: "ndx-capture"
blockedBy:
  - "22e4c58c-6192-4640-bc57-f52f3c6f72b4"
---

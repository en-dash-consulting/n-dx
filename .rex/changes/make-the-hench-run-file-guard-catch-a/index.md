---
id: "37c24e04-d6a6-4b91-9aa1-624761130fe6"
type: "change"
title: "Make the hench run-file guard catch a run file opened at module scope"
slug: "make-the-hench-run-file-guard-catch-a"
shortTitle: "Run-file guard catches module-scope leaks"
summary: "The check that fails a hench test file for leaving a run's files open misses files opened while the test file loads, outside any test. This closes that gap."
intent: "Follow-up to a16ac41f (the run-file guard, #1211), from Codex's review of the combined PR #1217 (review 6383547445, comment 4955957361). The guard starts recording only in `beforeAll`, after the test file's module code has run, so a run file opened at module scope is never attributed and its leak passes. Tests only. Approved by the user in the hub (\"Yes, fix all four\", 2026-12-16)."
touches:
  - "982f45e5-cb5f-41be-84a3-3736378247c9"
priority: "medium"
discoveredFrom: {"item":"a16ac41f-e1a5-4244-af78-340c70d8971d"}
tags:
  - "hench"
  - "tests"
  - "node26"
source: "codex-review-1217"
---

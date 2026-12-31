---
id: "854a25c6-c648-44de-af47-f6bf85e1ac26"
type: "task"
title: "Skip nightly coverage only after a successful run on main for that commit"
slug: "skip-nightly-coverage-only-after-a"
shortTitle: "Skip nightly coverage only after main passes for that commit"
summary: "Coverage is skipped if any earlier attempt looked at the same code, even one that failed. It will be skipped only when an earlier attempt finished properly, and the report will say so plainly when it has no numbers to show."
description: ".github/workflows/test-health.yml, job `changed`, and coverageSection in scripts/lib/test-health-report.mjs.\n\nNOW: any completed, not cancelled run of the workflow for the commit counts, so a run whose report job failed, or one started by hand on another branch with the same commit (it never writes the issue), stops coverage from being measured again.\n\nDO:\n- Count only runs with conclusion `success` and head_branch `main`, other than this one. Filter in the query (`branch=main&status=success`) and again in the jq. A successful run that itself skipped coverage counts too: it can only have skipped because an earlier one succeeded.\n- Consequence to state in the comments and TESTING.md: while a floor is missed or a leg fails, coverage runs again every night for the same commit. That is intended.\n- The failed-lookup and by-hand behaviour stays.\n- coverageSection with `skipped` and no earlier numbers: say that an earlier run of this commit succeeded and that no numbers are recorded here, mark the section incomplete, and give a headline so the first line of the report says coverage was not measured. The report must not read \"Nothing wrong\". It must not open an issue or comment for this alone.\n- Correct the workflow's header comment and TESTING.md.\n\nTESTS:\n- tests/e2e/test-health-workflow.test.js: run the `decide` step's real script with bash and a fake `gh` on PATH that serves recorded run lists through the step's own --jq filter (use the real jq if present; otherwise have the fake apply the filter's conditions and also assert the filter's text). Cases: no run; a failed run on main; a successful run on another branch; a successful run on main; only this run; a failed lookup; started by hand. Follow how other root tests run a workflow step's script, and skip on Windows as they do.\n- tests/unit/test-health-report.test.js: a night whose publication failed, then a scheduled run of the same commit: coverage runs. Skipped with no earlier numbers: not \"Nothing wrong\", no issue created, no comment on an existing one.\n\nNo changeset."
acceptanceCriteria:
  - "A failed run, or a run on another branch, does not make a scheduled run skip coverage"
  - "A successful run on main for the same commit does"
  - "Skipped coverage with no recorded numbers never reads as nothing wrong, and alone opens no issue and sends no comment"
  - "A failed publication followed by an unchanged scheduled run is covered by a test"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---

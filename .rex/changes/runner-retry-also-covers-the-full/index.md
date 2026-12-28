---
id: "613d301e-7512-4481-a57e-3c5f93eba22b"
type: "change"
title: "Runner retry also covers the full macOS suite started by hand"
slug: "runner-retry-also-covers-the-full"
shortTitle: "Automatic re-run for the full macOS suite"
summary: "The full Mac test run before a release needs five Mac machines, so it is the run most likely to lose jobs when GitHub has none free. Those jobs are now started again automatically too, within the same limits."
intent: "PR #1252's review found that .github/workflows/runner-retry.yml leaves out .github/workflows/macos-full.yml (name `macOS full suite`), which since #1257 holds five of the six macOS jobs and is started only by workflow_dispatch. Three places leave it out: the `workflows:` list, the job's `if:` (a run not from a pull request is admitted only when it is named CI), and COVERED_WORKFLOWS in scripts/lib/runner-retry.mjs. macos-full.yml has contents: read and publishes nothing, so the reason for leaving out the desktop workflows does not apply.\n\nDo this:\n1. runner-retry.yml: add `macOS full suite` to `workflows:`; in the job's `if:`, accept that name beside CI. Standalone executables stays pull_request only. Update the header comment to name the third workflow. Change nothing about permissions, checkout, env, concurrency or the time limit.\n2. scripts/lib/runner-retry.mjs: add `\".github/workflows/macos-full.yml\": { name: \"macOS full suite\", events: null }` to COVERED_WORKFLOWS. The branch-tip and newer-run checks already handle workflow_dispatch runs: keep them, MAX_ATTEMPT 7 and WAIT_MS as they are.\n3. The newer-run message says re-running \"would cancel it\". macos-full.yml has no concurrency group, so that is untrue for it. Reword it so it is true for all three workflows, for example that a newer run of this workflow exists, so this one is not re-run. The decision and its reason code stay the same.\n4. Tests: in tests/unit/runner-retry-workflow.test.js update the assertions that pin the two workflows and the `if:`, and check that no job name in macos-full.yml or its trigger makes it publish: its permissions are contents: read only. In tests/unit/runner-retry.test.js cover a macos-full.yml workflow_dispatch run: retried when only lost jobs are unsuccessful, skipped when the branch tip moved, when the branch is gone and when a newer run exists, given up at attempt 7. In tests/unit/ci-runner-retry.test.js cover the same run end to end: one re-run call after the wait, and at attempt 7 exit 1 with no comment.\n5. CONTRIBUTING.md, the paragraph on runner retries: name the full macOS suite, and say that only a pull-request run gets the give-up comment; for any other run the failed Runner retry run is the notice.\n\nDo not edit macos-full.yml, ci.yml or any other workflow. No changeset: nothing under packages/ changes. Do not skip or weaken a test or raise a timeout."
acceptanceCriteria:
  - "A completed macOS full suite run whose only unsuccessful jobs were lost for lack of a runner is re-run after the 10 minute wait and second check, up to run attempt 7"
  - "A macOS full suite run is not re-run when its branch moved or is gone, when a newer run of it exists, or when any other job did not succeed"
  - "Standalone executables runs are still retried only from a pull request, and the desktop workflows are still left out"
  - "The workflow's permissions, checkout rules, concurrency and time limit are unchanged"
  - "Tests cover the macOS full suite in the workflow file, the decisions and the script"
  - "CONTRIBUTING.md names the full macOS suite and says which runs get the give-up comment"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "high"
discoveredFrom: {"item":"420593fa-fe18-4380-a627-e69eedd6d6bd"}
tags:
  - "ci"
  - "macos"
source: "review"
---

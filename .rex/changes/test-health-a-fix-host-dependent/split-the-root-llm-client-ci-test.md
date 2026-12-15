---
id: "1f640218-7444-4424-ab05-9e9f72db2c1e"
type: "task"
title: "Split the \"root+llm-client\" CI test group so no job runs near its limit"
slug: "split-the-root-llm-client-ci-test"
shortTitle: "Split the root+llm-client CI test group"
summary: "One of the CI test jobs on macOS takes 13 to 17 minutes of a 20-minute limit and has been cancelled mid-run more than once, which shows up as a failed check on changes that broke nothing. This splits it into two shorter jobs so a cancelled job stops being a normal event."
description: "In `.github/workflows/ci.yml` the `root+llm-client` matrix group runs the root suite together with llm-client, lang-kit, lang-runtime and six language packs. On macOS it takes 13 to 15 minutes on most runners against a 20-minute limit; on 2026-12-14 it was cancelled at the limit on draft PR #1195 and took 16 min 43 s on rerun. Windows has been killed at its limit on the same group.\n\nSplit it into two groups on every OS: `root` alone, and a second group holding llm-client, lang-kit, lang-runtime and every lang pack. Twelve test jobs become fifteen. The group is one matrix entry shared by all three OS, so the split applies to all of them.\n\nDo not raise any timeout. Size and confirm the split on measured job times taken after the unit-tier guard task has moved the web server tests to the integration folder, and before Test health B adds root e2e tests.\n\nRenaming the group changes the check names `Tests (<OS>, root+llm-client)`. Whether those are required checks in branch protection is a repository setting this task cannot see or change; the PR description must name the old and new check names so the owner can update it.\n\nIf hench's guard refuses an edit to `.github/workflows/`, stop and report; do not work around the guard."
acceptanceCriteria:
  - "The CI test matrix has a `root` group and a separate group holding llm-client, lang-kit, lang-runtime and every lang pack, on Linux, macOS and Windows"
  - "No job's `timeout-minutes` is higher than before the change"
  - "On a CI run of this branch, each of the two new jobs finishes in under 75% of its limit on every OS, and the PR description gives the measured minutes per job"
  - "`scripts/grammar-suites.mjs` returns the right answer for both new groups, and a test pins that the group containing the packs builds grammars"
  - "The workflow's header comment states the new group count, job count and measured suite times"
  - "Every reference in the repository to the old check name `Tests (<OS>, root+llm-client)` is updated, and the PR description lists the old and new check names"
priority: "medium"
tags:
  - "testing"
  - "ci"
source: "ndx-capture"
blockedBy:
  - "0083c82a-8768-48ac-8374-8171d8ff8dd7"
---

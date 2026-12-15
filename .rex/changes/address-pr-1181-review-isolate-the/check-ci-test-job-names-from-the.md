---
id: "de3f8944-43e9-431c-97a5-36d8b5cb37ff"
type: "task"
title: "Check CI test job names from the workflow's own name template"
slug: "check-ci-test-job-names-from-the"
summary: "Makes the test that guards CI check names read the names GitHub actually shows."
description: "Review finding on tests/e2e/ci-node-versions.test.js ('keeps a distinct check name for each leg'). The test builds names as `${c.runner}, ${c.group}` and never reads jobs.test.name from .github/workflows/ci.yml, which is 'Tests (${{ matrix.runner }}, ${{ matrix.group }})'. If the workflow's template used matrix.os instead of matrix.runner, the 16 jobs would get 12 distinct names (both Linux legs use ubuntu-latest) and this test would still pass. Fix: read the test job's name: line (tests/helpers/github-workflow.js has parseJobs, matrixCombinations and substitute; add a small helper there if reading a job-level key is missing) and run it through substitute() for each matrix combination, then assert the resulting names are unique. Also pin the twelve Node 22 check names exactly (Tests (Linux|macOS|Windows, root+llm-client|rex+sourcevision|hench|web)), because branch protection requires them, so a rename that stays unique still fails. Verify the test fails when the template is switched to matrix.os, then restore it."
acceptanceCriteria:
  - "The uniqueness check substitutes the workflow's own jobs.test.name for every matrix combination"
  - "The twelve Node 22 check names are pinned exactly"
  - "Changing the name template to use matrix.os makes the test fail"
  - "tests/e2e/ci-node-versions.test.js passes on the current workflow"
priority: "high"
source: "ndx-capture"
---

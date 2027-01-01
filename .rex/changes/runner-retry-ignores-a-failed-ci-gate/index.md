---
id: "0223e2bb-d865-4183-b289-215072bea5df"
type: "change"
title: "Runner retry ignores a failed CI Gate when deciding what blocks a retry"
slug: "runner-retry-ignores-a-failed-ci-gate"
shortTitle: "Automatic re-run ignores the summary check"
summary: "A planned summary check turns red whenever any test job did not finish, including one GitHub had no machine for. Without this, that red summary would look like a real failure and stop the automatic re-run."
intent: "Review finding on PR #1252 (discussion_r5086208445). PR #1264 adds job `ci-gate`, check name `CI Gate`, to ci.yml: `if: always()`, `needs: [build, test]`, and it exits 1 when any needed job's result is not success. A job lost for want of a runner has the result cancelled, so the gate gets a runner and concludes failure. decideFromJobs in scripts/lib/runner-retry.mjs puts every job that is neither ok nor lost in `blocking`, so it would then answer skip, other-jobs-unsuccessful, and no such run would ever be retried.\n\nDo this:\n1. scripts/lib/runner-retry.mjs: export one constant for the check name `CI Gate`, with a comment saying why it is left out: it only repeats the results of the jobs it needs, so a real failure still blocks through its own job, and rerun-failed-jobs re-runs the gate too. In decideFromJobs leave a job out of `blocking` when its name is that constant AND its kind is `failed`. A gate cancelled by a person, superseded, killed by its time limit or unknown still blocks. The no-lost-jobs check stays first and unchanged, so a run where only the gate failed is not retried.\n2. tests/unit/runner-retry.test.js: lost job + failed gate = retry, with `blocking` empty; real failure + lost job + failed gate = skip, other-jobs-unsuccessful, with only the real failure in `blocking`; only the gate failed and nothing lost = none, no-lost-jobs; lost job + gate cancelled by a person = skip. Use the constant, not the literal.\n3. tests/unit/ci-runner-retry.test.js: one end-to-end case: a lost test job and a gate job with conclusion failure, a runner and steps, gives one re-run call after the wait.\n4. tests/unit/runner-retry-workflow.test.js: check the constant against ci.yml. `CI Gate` is not in ci.yml yet; it arrives with #1264. When ci.yml has a job `ci-gate`, resolve its check name with jobScalar, matrixCombinations and substitute from tests/helpers/github-workflow.js (the name is `${{ matrix.name }}` with the one-entry matrix `name: [CI Gate]`) and expect exactly the constant. When it has no such job, the test must say so in its name or a comment and still assert that no other job in ci.yml has the constant as its name. Write the check as a small function of the workflow text and also run it on two short inline samples, one with a matching gate job and one with a renamed gate, so the check is proven to work before #1264 lands.\n5. CONTRIBUTING.md, the runner retry paragraph: one short sentence saying a failed `CI Gate` does not stop a retry because it only repeats other jobs' results. Do not describe the gate further; #1264 documents it.\n\nDo not edit any workflow file. MAX_ATTEMPT, WAIT_MS and every other decision stay as they are. No changeset: nothing under packages/ changes. Do not skip or weaken a test or raise a timeout."
acceptanceCriteria:
  - "A run whose only unsuccessful jobs are lost jobs and a failed CI Gate is re-run"
  - "A run with a real failure is not re-run, with or without a failed CI Gate"
  - "A run where only CI Gate failed and no job was lost is not re-run"
  - "A CI Gate that ended any other way than failed still blocks a retry"
  - "The check name is in one constant, and a test compares it with ci.yml whenever ci.yml has a ci-gate job"
  - "No workflow file changes"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "high"
discoveredFrom: {"item":"420593fa-fe18-4380-a627-e69eedd6d6bd"}
tags:
  - "ci"
source: "review"
---

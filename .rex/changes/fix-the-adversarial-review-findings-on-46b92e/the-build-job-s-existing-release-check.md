---
id: "aa7e6367-57ad-4f4e-8751-135e86e9fa5f"
type: "task"
title: "The build job's existing-release check runs with a read-only token, which does not list draft releases"
slug: "the-build-job-s-existing-release-check"
shortTitle: "Draft check runs without draft visibility"
description: "Verdict: should-fix. Severity medium. Not confirmed in a live run; based on GitHub's documented rule that draft releases are listed only for users with push access.\n\nTrigger: a draft desktop-v<v> exists and someone runs the workflow again. The build job (permissions contents: read) does not see the draft, the macOS build runs and the attest job signs provenance for a second, different binary under the same file names; only publish (contents: write) refuses. RELEASING step 1 and the PR body claim drafts are included.\n\nFix: (a, recommended) a preflight job after the guard with contents: write and no checkout that reads the version through the contents API at the run's sha and runs both lookups; build needs it. (b) leave the jobs and correct RELEASING and the comment to say only publish sees drafts."
acceptanceCriteria:
  - "The existing-release lookup that gates the build runs with a token that lists draft releases, in a job that runs no project code"
  - "The workflow test asserts that the lookup job holds contents: write and has no checkout step"
priority: "medium"
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
source: "ndx-adversarial-review"
---

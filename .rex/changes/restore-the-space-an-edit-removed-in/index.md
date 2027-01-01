---
id: "7bb37f57-31c2-4412-8210-9e62814c6268"
type: "change"
title: "Restore the space an edit removed in the runner retry's decisions file"
slug: "restore-the-space-an-edit-removed-in"
summary: "The last change to the automatic re-run accidentally altered the spacing of one unrelated line. This puts it back so reviewers see only the real change."
intent: "In scripts/lib/runner-retry.mjs, `const OK_CONCLUSIONS =new Set(` lost the space after `=` in commit 91263c6ec. Make it `const OK_CONCLUSIONS = new Set(` again. Change nothing else. No changeset."
acceptanceCriteria:
  - "The line reads `const OK_CONCLUSIONS = new Set([\"success\", \"skipped\", \"neutral\"]);` and nothing else in the file changes"
  - "The runner-retry tests pass"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "low"
discoveredFrom: {"item":"0223e2bb-d865-4183-b289-215072bea5df"}
tags:
  - "ci"
source: "review"
---

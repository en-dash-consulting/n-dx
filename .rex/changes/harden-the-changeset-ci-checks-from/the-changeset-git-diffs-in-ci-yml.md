---
id: "aa0fccd8-cdb8-4995-bad2-40275628d0c3"
type: "task"
title: "The changeset git diffs in ci.yml print raw paths, so non-ASCII changeset names are checked"
slug: "the-changeset-git-diffs-in-ci-yml"
description: "Severity low (adversarial review of PR #1108; verdict not-worth-fixing on reachability, captured because the fix is one flag). Failure: git quotes paths with bytes outside ASCII (core.quotePath), so editing .changeset/café.md shows as 'M \".changeset/caf\\303\\251.md\"'; isChangesetFile rejects the quoted path and both the guard and is-version-pr ignore it (reproduced). 0 of 173 current changesets have such names. Fix: run each changeset git diff in ci.yml as 'git -c core.quotePath=false diff ...' and pin the flag in the e2e test."
acceptanceCriteria:
  - "Every changeset git diff in ci.yml's two changeset steps passes -c core.quotePath=false"
  - "tests/e2e/ci-changeset-checks.test.js rejects a ci.yml copy without the flag"
priority: "low"
source: "ndx-adversarial-review"
---

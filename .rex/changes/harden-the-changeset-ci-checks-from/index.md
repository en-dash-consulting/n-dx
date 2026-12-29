---
id: "24e92eaa-8cab-42af-868e-d020fe42278d"
type: "change"
title: "Harden the changeset CI checks from the PR #1108 review"
slug: "harden-the-changeset-ci-checks-from"
summary: "Three gaps an adversarial review of PR #1108 found in the new changeset checks: the guard silently passes if its input stops arriving, a normal PR can delete someone else's pending release note, and unusual file names slip past both checks."
intent: "Follow-up to change c3ee8669 (Release PRs pass their required checks without a bypass), from the adversarial review of PR #1108. Files: .github/workflows/ci.yml (steps 'Forbid edits to existing changesets' and 'Validate changesets'), scripts/changeset-pr-checks.mjs, tests/unit/changeset-pr-checks.test.js, tests/e2e/ci-changeset-checks.test.js. No package source changes, so no changeset (an empty one stalls the Release run)."
acceptanceCriteria:
  - "Each task's acceptance criteria hold and the scoped tests pass"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "medium"
source: "ndx-adversarial-review"
---

---
id: "96063cba-8681-4540-ace2-ecb9871319d4"
type: "change"
title: "Address PR #1181 review: isolate the test Git config, read real CI job names, and scan TSX in the compiler API policy"
slug: "address-pr-1181-review-isolate-the"
shortTitle: "PR 1181 review fixes"
summary: "Three should-fix review findings on the Node 26 / TypeScript 7 pull request, all in test infrastructure: two worktrees running suites at once overwrite each other's Git test config, the CI check-name test builds its own names instead of reading the workflow's, and the compiler API policy skips .tsx sources."
intent: "Follow-up to the Node 26 change, from the pull request's review. Test-only; no package source changes."
acceptanceCriteria:
  - "Each of the three review findings is fixed and has a test or reproduction showing it"
  - "The affected suites pass on Node 22 and Node 26"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "high"
discoveredFrom: {"item":"e56a43b5-2ebd-4d58-86f8-7d089082cd97"}
source: "ndx-capture"
---

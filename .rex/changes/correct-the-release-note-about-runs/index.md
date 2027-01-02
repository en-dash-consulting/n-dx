---
id: "9d29515f-b04d-4a9c-9d9d-700f10547b18"
type: "change"
title: "Correct the release note about runs without fix rounds"
slug: "correct-the-release-note-about-runs"
shortTitle: "Correct the spend-cap release note"
summary: "A release note says runs without fix rounds are unaffected, but the exact-cap fix applies to them too. This corrects it before release."
intent: "Review of PR 1312 found that the last line of .changeset/hench-spend-caps-count-fix-sessions.md is no longer true. It says runs without fix rounds are unaffected and reach both limits at the same cost as before. The exact-cap fix in the same PR changed the comparison for every run, including API runs with no review, so such a run can now stop where it used to start one more request.\n\nReplace only that last line with: Runs without fix rounds count the same usage as before. The rounding fix also applies to them when their spend lands exactly on a limit.\n\nEdit no other line and no other file: no product code, tests or other changesets. Check with: pnpm exec changeset status, and pnpm exec vitest run tests/e2e/changeset-body-policy.test.js. Run no full suite."
acceptanceCriteria:
  - ".changeset/hench-spend-caps-count-fix-sessions.md no longer says runs without fix rounds are unaffected or reach both limits at the same cost as before"
  - "It says those runs count the same usage as before, and that the rounding fix applies to them when spend lands exactly on a limit"
  - "No other changeset, product or test file changes, and changeset status and the changeset body policy test pass"
touches:
  - "7dcba8e2-05e4-42bd-9172-4e146c692916"
priority: "high"
discoveredFrom: {"item":"722ccef7-644a-4efe-8ee1-d2366807a113"}
source: "Codex review of PR 1312"
---

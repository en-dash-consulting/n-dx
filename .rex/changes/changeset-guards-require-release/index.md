---
id: "cf49e9b1-111b-4fab-9e45-ccfbe4f1bace"
type: "change"
title: "Changeset guards: require release evidence and allow a labelled opt-out"
slug: "changeset-guards-require-release"
summary: "Two follow-ups to PR #1108's changeset checks: only a real release counts as the release PR, and a maintainer can label a PR to deliberately edit or delete a pending release note (polishing notes before a release, or reverting a feature)."
intent: "Follow-up to changes c3ee8669 and 24e92eaa on PR #1108. (1) Must-fix review comment by ryrykeith on scripts/changeset-pr-checks.mjs:57 (Dec 11): classifyVersionPr returns versionPr=true for a branch that deletes the last changeset with no additions and none remaining, with no evidence of a release, so an ordinary PR can skip changeset status (and now the deletion guard). (2) The user chose an opt-out label after seeing that the guards would have blocked PR #1160 (edited 8 pending changesets for the 1.0.0 notes) and a revert PR of a feature whose changeset is pending (3901c045b, 8fc01067e). Files: .github/workflows/ci.yml (Build & Validate changeset steps), scripts/changeset-pr-checks.mjs, tests/unit/changeset-pr-checks.test.js, tests/e2e/ci-changeset-checks.test.js, .claude/skills/ndx-release-notes/SKILL.md. No package source changes, so no changeset."
acceptanceCriteria:
  - "Each task's acceptance criteria hold and the scoped tests pass"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "high"
source: "pr-review"
---

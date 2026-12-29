---
id: "f23c586a-fd01-4289-9c06-3736f8263d32"
type: "change"
title: "Changeset checks handle desktop releases and instruction-file PRs"
slug: "changeset-checks-handle-desktop"
shortTitle: "Changeset checks: desktop releases and instruction files"
summary: "The automatic release pull request still fails its checks when a desktop release note is pending, and a pull request that only edits assistant instruction files is asked for a release note it does not need. This change fixes both, so releases merge without an override and small documentation fixes are not blocked."
intent: "Follow-up to c3ee8669, 24e92eaa and cf49e9b1 on PR #1108, found while bringing main in on 2026-12-23. (1) Release PR #1192 leaves two changesets in its tree because they name only the private @n-dx/desktop, which Changesets 3 does not version by default, so classifyVersionPr rejects it (\"2 changeset(s) remain in the tree\"). (2) PR #1255 adds four one-line CLAUDE.md files under packages/web/src and fails Validate changesets, though those files are never published. Files: .changeset/config.json, .github/workflows/ci.yml, tests/unit, tests/e2e/ci-changeset-checks.test.js, RELEASING.md, .claude/skills/ndx-release-notes/SKILL.md. No package source changes, so no changeset (an empty one stalls the Release run)."
acceptanceCriteria:
  - "Each task's acceptance criteria hold and the scoped tests pass"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "high"
discoveredFrom: {"item":"cf49e9b1-111b-4fab-9e45-ccfbe4f1bace"}
tags:
  - "ci"
  - "release"
---

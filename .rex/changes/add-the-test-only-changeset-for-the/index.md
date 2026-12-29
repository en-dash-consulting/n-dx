---
id: "1263366d-1aab-4ff3-aa86-83086148b672"
type: "change"
title: "Add the test-only changeset for the hench scratch cleanup"
slug: "add-the-test-only-changeset-for-the"
summary: "Adds the release note entry CI requires because a test inside the hench package changed."
intent: "Follow-up to 8847a71e. CI's Validate changesets step fails: packages/hench/tests/integration/codex-scratch.test.ts changed @n-dx/hench and the branch adds no changeset. Read .claude/skills/ndx-release-notes/SKILL.md first. Add one new file under .changeset/ with a patch bump for @n-dx/hench only, body starting 'Test-only:', saying the Codex scratch test retries its temp-dir removal so a Windows EBUSY no longer fails it. Not an empty changeset. Change no other file except the PRD record. This corrects 8847a71e's 'No changeset: tests only' note."
acceptanceCriteria:
  - "pnpm exec changeset status --since=origin/main exits 0 once the changeset is committed"
  - "tests/e2e/changeset-body-policy.test.js passes"
touches:
  - "3181cbc2-b8b7-45cf-98cc-abccadfe7352"
priority: "high"
source: "PR #1259 CI run 52333997301; follow-up to 8847a71e-ef92-41f2-a0bb-bdd96243a14e"
---

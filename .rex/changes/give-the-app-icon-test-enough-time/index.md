---
id: "dc97852a-0c4f-402e-936c-fdea0a278e37"
type: "change"
title: "Give the app icon test enough time under coverage"
slug: "give-the-app-icon-test-enough-time"
summary: "One desktop test runs ten times slower when coverage is measured and can run out of time. A longer limit keeps the new nightly check from raising a false alarm."
intent: "\"app icon > matches what the script generates\" in packages/desktop/tests/unit/app-icon.test.ts takes 95 ms normally and 1021 ms with --coverage on an idle Mac. It ran past vitest's 5000 ms default in a coverage run beside the root suite on 2026-12-29, and passed twice when run again. It is pure CPU work: rendering and decoding a 1024 x 1024 image pixel by pixel. The nightly Test health run measures this suite under coverage on a small CI machine.\n\nDO: give that one test an explicit 30 s limit, with a one-line comment saying why. Change no assertion and no other test. Do not raise the suite's default.\n\nChangeset: its own file for @n-dx/desktop only, patch, as .changeset/desktop-smoke-temp-dir-retry.md does: a file that mixes desktop with published packages fails `changeset status`. Read .claude/skills/ndx-release-notes/SKILL.md first."
acceptanceCriteria:
  - "The test has its own 30 s limit and a comment with the reason"
  - "No assertion and no other test changes"
  - "`pnpm changeset status --since=origin/fix/unit-guard-blame` exits 0"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "medium"
discoveredFrom: {"item":"8a1512c5-8b7c-4dad-99af-7e95811e0411"}
tags:
  - "trust-in-ci"
source: "ndx-capture"
---

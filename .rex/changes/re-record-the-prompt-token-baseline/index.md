---
id: "1da6702c-bd29-455c-bf09-3694632a6cb8"
type: "change"
title: "Re-record the prompt-token baseline after the release-notes skill edit"
slug: "re-record-the-prompt-token-baseline"
summary: "A test that tracks how much text the assistant instructions use is failing because PR #1108 lengthened one skill. This updates the recorded figure so the test suite is green again."
intent: "Follow-up to change c3ee8669 (Release PRs pass their required checks without a bypass), found in the adversarial review of PR #1108. That change's paragraph in .claude/skills/ndx-release-notes/SKILL.md grew skill tokens from 26655 to 26737, so tests/e2e/prompt-census.test.js ('the checked-in baseline still describes what the repo measures now') fails and the root+llm-client test jobs are red on every OS. Restoring main's SKILL.md makes it pass, so the skill edit is the only cause."
acceptanceCriteria:
  - "tests/e2e/prompt-census.test.js passes"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "high"
source: "ndx-adversarial-review"
---

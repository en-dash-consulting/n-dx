---
id: "a913fee2-8447-4175-9579-fc8ff39f84c2"
type: "change"
title: "Runner retry updates only a give-up comment it posted itself"
slug: "runner-retry-updates-only-a-give-up"
summary: "The automatic re-run posts one notice on a pull request when it gives up. This makes sure it only ever edits its own notice, never a comment someone else wrote."
intent: "scripts/ci-runner-retry.mjs, postGiveUpComment: it updates the first PR comment whose body starts with the run's hidden marker, whoever wrote it. The repository is public, so anyone can post a comment with that marker, and the give-up notice would then be written into their comment, or the update refused. Match only comments whose author is GitHub Actions: user.login is `github-actions[bot]` and user.type is `Bot`. Otherwise post a new comment. Add a test in tests/unit/ci-runner-retry.test.js where another user's comment carries the marker: nothing is patched and one new comment is posted. Give the existing update test's comment the bot author. Change nothing else. No changeset."
acceptanceCriteria:
  - "A comment by any other author that starts with the marker is never edited, and a new comment is posted"
  - "A second give-up for the same run still updates the comment the workflow posted"
  - "The runner-retry tests pass"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "medium"
discoveredFrom: {"item":"420593fa-fe18-4380-a627-e69eedd6d6bd"}
tags:
  - "ci"
source: "review"
---

---
id: "4783cec2-b08d-48b5-96a2-80f798111d37"
type: "change"
title: "Remove the Claude usage test's temp folder through the retrying helper"
slug: "remove-the-claude-usage-test-s-temp"
shortTitle: "Retry temp-folder removal in the usage test"
summary: "One new test cleans up its temporary folder in a way that can fail on Windows. It now uses the shared cleanup that waits and retries, so the test only fails for real problems."
intent: "`tests/e2e/temp-dir-removal-policy.test.js`, new on `main`, fails on this branch after the merge:\n\n`packages/hench/tests/integration/claude-result-usage.test.ts:57  rm(dir, { recursive: true, force: true })`\n\nThe test starts a process, so it must remove its directory with `removeTempDir` from `tests/temp-dir.mjs`. Other hench tests import it as `../../../../tests/temp-dir.mjs` (adjust the depth to the file). Drop the `rm` import if nothing else uses it.\n\nChange only that test file. Do not add an exception to the policy test. No changeset: this is test code of a fix that already has one on this branch."
acceptanceCriteria:
  - "tests/e2e/temp-dir-removal-policy.test.js passes with no new exception."
  - "packages/hench/tests/integration/claude-result-usage.test.ts passes, and no other source or test file changes."
touches:
  - "5f775d38-468c-42a8-9c81-2a1ce800a983"
priority: "high"
discoveredFrom: {"item":"3558be9b-a150-4c01-bb13-090ab4e9a7ad"}
tags:
  - "hench"
  - "tests"
source: "side-session: usage double count"
---

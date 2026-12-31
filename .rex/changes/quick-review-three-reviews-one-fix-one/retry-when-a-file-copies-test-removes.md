---
id: "fc616966-7734-4025-9d99-d47e89e02c81"
type: "task"
title: "Retry when a file-copies test removes its git folder"
slug: "retry-when-a-file-copies-test-removes"
summary: "A new rule on the main branch asks every test to retry when it deletes a folder. One new test did not, which would have failed the checks."
description: "In `packages/hench/tests/integration/file-copies.test.ts`, the test \"throws instead of reading a tree git cannot report as clean\" calls `rmSync(at(\".git\"), { recursive: true })`. Main's `tests/e2e/temp-dir-removal-policy.test.js` refuses a recursive removal without a retry. Add `maxRetries: 10, retryDelay: 100`, as the `afterEach` above it does. Leave `force` out: the removal must fail the test when the folder is not there. Change nothing else. No changeset."
acceptanceCriteria:
  - "The removal in that test retries, and the test still passes"
priority: "low"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-3"
source: "ndx-capture"
---

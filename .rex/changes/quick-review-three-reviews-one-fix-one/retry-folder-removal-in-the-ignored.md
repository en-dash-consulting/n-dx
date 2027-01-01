---
id: "4071bb97-bd8e-4adc-8a1a-abeef153a7ba"
type: "task"
title: "Retry folder removal in the ignored-files tests"
slug: "retry-folder-removal-in-the-ignored"
summary: "Two lines in the new ignored-files tests delete a folder without retrying, which a newer rule on main rejects. They now retry like the other tests."
description: "`main` has a newer policy test, `tests/e2e/temp-dir-removal-policy.test.js`, that this branch does not have yet. It rejects a recursive removal without retries in a test file that starts processes. On a merge with `main` it fails for two calls in `packages/hench/tests/integration/unignored-files.test.ts`: the `rmSync(join(projectDir, \"build\"), { recursive: true })` and the `rmSync(join(projectDir, \"generated\"), { recursive: true })`.\n\nAdd `maxRetries: 10, retryDelay: 100` to both, the way this file's own `afterEach` and the other hench tests do. Do not import `tests/temp-dir.mjs`: it exists only on `main`. Change nothing else. Tests only, so no changeset."
acceptanceCriteria:
  - "No recursive removal in unignored-files.test.ts runs without retries"
priority: "medium"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-3"
  - "tests"
source: "ndx-capture"
---

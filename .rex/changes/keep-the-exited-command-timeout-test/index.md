---
id: "f31a3a67-39c0-4410-81ab-fcfb1e0257b8"
type: "change"
title: "Keep the exited-command timeout test cleaning up after a failed folder removal"
slug: "keep-the-exited-command-timeout-test"
shortTitle: "Clean up every folder after a failed removal"
summary: "When one temporary folder cannot be deleted, this test stops tidying up and leaves a second helper program unstopped. It will now try every folder and still report the first problem, so a failure shows its real cause."
intent: "Review comment on PR 1280 (https://github.com/en-dash-consulting/n-dx/pull/1280#discussion_r5112234589), a follow-up to 7fa4780d. Reproduced on 1937d16ea.\n\nIn packages/llm-client/tests/integration/exec-exited-child-output-open-windows.test.ts, `afterEach` loops over every attempt's directory and calls `rm` in a `finally`. If that rejects, the loop exits at once. With the worker's start delayed 1200 ms (so there are two attempts) and EBUSY injected on the first `rm`, the second directory gets no `stop` file and stays behind with pid.txt and beat.txt. An earlier `stopHelpers` error is hidden by the EBUSY.\n\nDo, in that one test file only:\n- Give each directory's removal its own try/catch that pushes into the existing `failures` array, separate from the stop step's. Every directory gets a stop attempt and then a removal attempt, whatever failed before.\n- After the loop, throw the first recorded failure, as now. A stop error in a directory comes before that directory's removal error.\n- Remove through the shared `removeTempDir` from tests/temp-dir.mjs (imported as other llm-client tests do) in place of the hand-written `rm` options, and drop the unused `rm` import. It keeps the same retry budget. On Windows it warns instead of throwing when a lock outlasts the retries, which is the repository's policy; any other removal error still reaches `failures`.\n- Keep the comment in afterEach true, and short.\n\nChange nothing else: the two attempts, their timeouts, every assertion and the 16 s limit stay. Leave no injection or debug code in the test. No product source changes. The PR's existing changeset (.changeset/llm-client-exited-output-open-test-start.md) already covers this test; add no second one. Do not edit sibling tests."
acceptanceCriteria:
  - "With the first removal failing, the second directory still gets a stop file and is removed, and the test reports the removal error"
  - "When a stop error and a removal error both happen, the stop error that came first is the one reported"
  - "Removal goes through the shared temp-directory helper, and tests/e2e/temp-dir-removal-policy.test.js passes"
  - "Every existing assertion, the retry windows and the 16 s limit are unchanged"
  - "No file under a package's src changes and no second changeset is added"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "high"
discoveredFrom: {"item":"7fa4780d-6268-4df5-9715-1d94a1249945"}
tags:
  - "ci"
  - "tests"
source: "ndx-capture"
---

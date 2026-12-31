---
id: "03aca164-2430-4a46-a262-c23d611d9e5c"
type: "task"
title: "Find and fix the credential store takeover test failures"
slug: "find-and-fix-the-credential-store"
summary: "Our most frequent random test failure is in the check that several programs can save credentials at once. This finds out why it fails and fixes that, instead of just giving it more time."
description: "packages/llm-client/tests/e2e/credential-store-writers.test.ts, \"writers racing to take over a dead holder's lock lose no update\". It failed 10 CI jobs on 10 branches, 7 of them after 3c8cc247f. The reused-PID cause in https://github.com/en-dash-consulting/n-dx/issues/1099 was fixed in #1124.\n\nOf the 7 later failures, 5 hit the 120 s test timeout and 2 (jobs 145477423673 and 150315381843) had one writer exit 1. The log holds no writer error, although startWriter passes stderr through. Capture each writer's stderr and put it in the assertion message first; choose the fix from what it shows. The fault may be in the lock in packages/llm-client/src/credential-store.ts and not in the test."
acceptanceCriteria:
  - "A failing writer's error text and its round number appear in the test failure"
  - "The cause of both failure kinds, timeout and exit 1, is recorded on issue #1099 or in the commit message"
  - "The test still runs 10 rounds of 10 writers"
  - "If the lock itself is at fault, the product code is fixed and has its own test"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---

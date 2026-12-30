---
id: "5e2d21c9-8690-442f-9a98-f0de6de9dc55"
type: "task"
title: "The hub can adopt the identity of a process that reused the server's pid after it answered"
slug: "the-hub-can-adopt-the-identity-of-a"
shortTitle: "Confirm the process after reading it"
summary: "Makes sure the hub only ever stops its own dashboard server, not an unrelated program that happened to get the same process number."
description: "https://github.com/en-dash-consulting/n-dx/pull/1232#discussion_r4983954663. identifyAdopted() in packages/web/src/hub/children.ts reads the identity after the status answer. If the server exits after answering and the system reuses its pid before the read, the replacement's identity is stored and the later check compares the replacement with itself, so it is signalled.\n\nFix: read a candidate identity first, then require a fresh /api/status answer for the same project naming the same pid before storing it. Keep the final identity check before each signal. Every caller (attach's retry, the health tick, the last chance in stopNow) goes through the same confirmation. Correct the comment that says the pid cannot have been reused. A probe cancelled by close() stores nothing.\n\nScope: packages/web/src/hub/children.ts and packages/web/tests/integration/hub-adopted-pid-guard.test.ts. Do not skip, weaken or delete a test, change an existing assertion to suit the new code, or raise a timeout. Every decoy process a test signals must be one that test spawned. Update .changeset/hub-adopted-pid-guard.md where its wording stops being true; do not add a second changeset for this unreleased fix."
acceptanceCriteria:
  - "A test where the server stops answering between the first response and the retry, and the retry then reads a stable other identity, shows no SIGTERM and no SIGKILL; it fails on the code before this task"
  - "A test where the fresh answer names another pid or another project shows the candidate identity is not stored"
  - "The existing cases that identify a server on attach's retry and on a later health check still pass"
priority: "critical"
tags:
  - "pr-review"
source: "pr-review"
blockedBy:
  - "85c6c9f4-21d8-4eb4-9cdb-055ba818e7aa"
---

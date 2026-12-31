---
id: "b2f9009b-41f9-4959-b7de-ffed02901eeb"
type: "task"
title: "Name the owning file in unit-test guard failures"
slug: "name-the-owning-file-in-unit-test"
summary: "The error for a broken test rule will name the file that caused it, and say when that differs from the file that was running."
description: "Track which test file started the asynchronous work behind each spawn, for example with AsyncLocalStorage entered per file, and use that in attempt() in tests/unit-tier-guard.mjs. When the owner is known and is not the active file, name both. When it cannot be known, say so and do not present the active file as the culprit. The violation must still fail the run."
acceptanceCriteria:
  - "A fixture where one file leaks a spawn into the next fails with a message naming the leaking file"
  - "An unknown owner is reported as unknown"
  - "A leaked spawn still fails the run"
  - "A file's own violation reads as it does today"
  - "The unit-tier register's results are unchanged for files that do not leak"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
blockedBy:
  - "99305280-ccc9-4f3e-8aed-8c5eeb7a2ad1"
---

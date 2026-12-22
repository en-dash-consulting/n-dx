---
id: "86559926-1997-4f95-b996-8a333ce02300"
type: "task"
title: "The reused-pid guard test never reaches the identity comparison it describes"
slug: "the-reused-pid-guard-test-never"
shortTitle: "Rename the reused-pid guard test"
description: "Verdict: should-fix (wording). Severity low; the comparison is covered by the stubbed identity-changed test and the reader tests.\n\nhub-adopted-pid-guard.test.ts \"does not signal a recorded pid that is no longer the process it adopted\" sets sup.record.pid to another pid, so stopNow takes the pid-mismatch branch and never calls the identity reader; its comment says the identity differs on every reader. Rename it to say a record pid the supervisor did not adopt is never signalled, and correct the comment. The PR body's \"No existing hub test changed\" is also inaccurate: hub-registry-heal.test.ts now reports server.pid from its stand-in."
acceptanceCriteria:
  - "The test's name and comment describe the pid-mismatch branch it exercises"
priority: "low"
tags:
  - "ndx-adversarial-review"
  - "severity:low"
source: "ndx-adversarial-review"
---

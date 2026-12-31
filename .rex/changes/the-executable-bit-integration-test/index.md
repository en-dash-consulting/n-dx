---
id: "b61b5905-d21e-4b5a-b85f-e1bc8282f830"
type: "change"
title: "The executable-bit integration test fails on Windows"
slug: "the-executable-bit-integration-test"
shortTitle: "Execute-bit test fails on Windows"
summary: "The Windows test suite runs a POSIX permission test that its filesystem APIs cannot satisfy."
intent: "Verdict: must-fix\n\nRun the Hench integration suite on the Windows CI runner. The mode-only test writes check.sh, snapshots it, and calls chmodSync with 0755 before expecting a changed path. Windows Node chmod changes the writable attribute and cannot make this execute-bit transition. Git normally initializes core.fileMode=false there as well. The snapshots are identical and the first assertion receives an empty array. The test runs on Windows without a platform guard.\n\nEvidence: packages/hench/tests/integration/review-repairs-nested.test.ts:70"
acceptanceCriteria:
  - "Run the POSIX execute-bit assertion on filesystems supporting that mode change, while continuing to cover the fileMode-off path where applicable."
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "high"
tags:
  - "ndx-adversarial-review"
  - "severity:high"
source: "ndx-adversarial-review"
---

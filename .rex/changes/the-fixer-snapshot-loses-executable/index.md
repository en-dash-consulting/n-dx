---
id: "a31966f8-fcf2-459c-846d-77c74b2128da"
type: "change"
title: "The fixer snapshot loses executable-bit changes on already-dirty files"
slug: "the-fixer-snapshot-loses-executable"
shortTitle: "Fix snapshots miss owner execute changes"
summary: "A mode-only repair can disappear from the fix record when the file already had a group execute bit."
intent: "Verdict: must-fix\n\nOn POSIX with core.fileMode=true, let the executor edit the bytes of tracked bin/check.sh and leave mode 0654, where only the group execute bit is set. The fixer adds owner execute permission, producing 0754 with identical bytes. Git tracks the owner execute bit, so this changes its mode from 100644 to 100755. Both snapshots use mode & 0111 and append +x, so the fixed finding is deferred for no file change and self-review is missing the file.\n\nEvidence: packages/hench/src/agent/analysis/review-repairs.ts:84"
acceptanceCriteria:
  - "Compare the executable bit Git records for the file, including the transition from group-only execute to owner execute."
touches:
  - "6eb227af-ffb2-4f39-8f62-d4afbad09a57"
priority: "medium"
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
source: "ndx-adversarial-review"
---

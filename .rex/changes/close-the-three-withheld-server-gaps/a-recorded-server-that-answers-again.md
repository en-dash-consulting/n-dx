---
id: "4a0dd8b0-6b44-4171-a813-341579144f79"
type: "task"
title: "A recorded server that answers again is left running beside its replacement"
slug: "a-recorded-server-that-answers-again"
shortTitle: "Recovered server gets a duplicate"
summary: "An old server that was briefly unreachable is stopped before its replacement starts, instead of the two running side by side."
description: "Review comment 4984589283 on children.ts replaceRecorded(). When attach's probe failed (a 503, say) this.adopted is null. On the next tick with a binary, stopNow() treated the live pid as not the adopted one, cleared the record and spawned, with no second status probe and no stop. Fix: replaceRecorded() first asks a live, unconfirmed recorded server again; if it now answers for this project naming the recorded pid it is adopted (identity read under identifyAdopted's fresh-answer rule), then stopped under the normal guard, or kept withheld while its identity cannot be read."
acceptanceCriteria:
  - "A test that switches the stand-in back to ok before the retry shows the old server is signalled and one replacement spawned; it fails on the code before this task"
  - "A test shows that the same server, when its identity cannot be read, is kept on the record unsignalled and nothing is spawned beside it; it fails on the code before this task"
priority: "critical"
source: "pr-review"
---

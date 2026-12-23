---
id: "08e6c864-5bd7-4cb7-8a56-68ec16f2fe77"
type: "task"
title: "Make rex's prd-model-transaction test reach the same file-lock branches on every run"
slug: "make-rex-s-prd-model-transaction-test"
shortTitle: "Prd-model-transaction test: lock-branch coverage on every run"
summary: "One rex test takes a slightly different path through the lock code depending on timing, so the coverage overlap report for rex changes in about one run in five. Making that path fixed lets the report be trusted run to run."
description: "Found while making the coverage overlap report reproducible (task c7f7c9b0). With every file isolated, rex recordings match except tests/unit/store/prd-model-transaction.test.ts, which covers 1041 lines in most runs and 1039 in about one in five (5 single-file recordings: 4 vs 1). The two lines are packages/rex/src/store/file-lock.ts:180 (assessLock's `return { kind: \"gone\" }` when stat fails) and :375 (the `continue` on a gone verdict). The test 'waits for another process's lock…' unlinks the held lock while the transaction polls every 10 ms; the branch runs only when the unlink lands between the failed exclusive create and the stat. Either make the interleaving deterministic (an injectable seam or a dedicated file-lock test that forces the gone verdict, with this test not depending on the window), or document why the variance is acceptable."
acceptanceCriteria:
  - "Five single-file recordings of prd-model-transaction.test.ts with the per-test provider report the same covered lines"
  - "No assertion is dropped, no test is skipped, and no timeout is changed"
priority: "low"
tags:
  - "test-health"
---

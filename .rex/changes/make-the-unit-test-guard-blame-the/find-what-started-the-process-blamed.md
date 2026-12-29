---
id: "99305280-ccc9-4f3e-8aed-8c5eeb7a2ad1"
type: "task"
title: "Wait for the tree kill that was blamed on provider-session"
slug: "find-what-started-the-process-blamed"
shortTitle: "Wait for the kill blamed on provider-session"
summary: "The program blamed on an innocent test was started by a different test, through product code that stops a command without waiting for it. Waiting for it fixes both the false blame and a real gap in the product."
description: "CAUSE, FOUND 2026-12-28. packages/llm-client/src/vendor-session.ts:258 starts `void terminateProcessTree(...)` when a fork reports its parent's id, and nothing waits for it. The turn settles when the CLI closes by itself, so the kill can outlive sendTurn. The test that takes this path is \"rejects invalid child identity: parent\" in tests/integration/vendor-session.test.ts.\n\nEvidence:\n- On Linux a kill reads /proc for up to INTERRUPT_SCAN_MS (1000 ms) and starts `ps` only when that read fails. macOS starts `ps` at once, so there it always starts inside its own file, which is why the macOS logging found nothing.\n- The tests after this one use synchronous child processes, which stall the read. Run with the Linux path on macOS (250 fake /proc entries), it took 185 ms against 7 ms for each awaited kill; with 1000 entries it hit the limit and `ps` started at +1030 ms, about 50 ms before the file ended.\n- CI run 52400629757, job 162087850478: vendor-session.test.ts finished at 22:44:04.275 and the blamed file at 22:44:04.720, in the same shared project.\n- With the read stalled and an innocent unit file next in the worker, the run fails with CI's exact message and the same stack frames. With the kill awaited before the turn settles, the same setup passes.\nCI itself was not re-run, and the read's timeout there is inferred from `ps` having run at all.\n\nDO:\n1. vendor-session.ts: a turn that starts this kill settles only after the kill has finished. terminateProcessTree never rejects, but do not let a throw hang the turn. The turn's result stays as it is now.\n2. exec.ts has the same fault: when output passes maxBuffer, `void stopChild()` runs and the close handler settles without waiting. Settle after stopChild, as the timeout and abort paths do (stopThenFinish), with the same result fields as now, plus treeKill when there is one, as those paths give. Keep one kill per command.\n3. A regression test for each, which fails without the fix. Drive it with an injected or mocked kill held open by the test, not by timing.\n4. Check the package for any other kill whose promise is dropped, and name each one read in the commit message. codex-scratch-env.ts and codex-model-list.ts already settle in the kill's then.\n\nChangeset: patch, @n-dx/llm-client; read .claude/skills/ndx-release-notes/SKILL.md first."
acceptanceCriteria:
  - "The file and call that started the process are named, with the evidence, in this item"
  - "A fork turn that reports its parent's id settles only after its tree kill has finished"
  - "A command stopped for exceeding maxBuffer settles only after its tree kill has finished"
  - "Each has a regression test that fails without the fix and does not depend on timing"
  - "Results returned to callers are otherwise unchanged"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---

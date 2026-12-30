---
id: "db35045c-4ca5-4a00-9199-fc1442f25e6b"
type: "task"
title: "Make the hub update-restart test check the hub's dispatch order, not child start order"
slug: "make-the-hub-update-restart-test-check"
shortTitle: "Update-restart test checks hub dispatch order"
summary: "The test decides which run came first by which helper process wrote its log line first, which is a race. It should check the order the hub actually started them, so it stops failing at random but still catches a real ordering bug."
description: "Failure: `packages/web/tests/integration/hub-update-restart.test.ts:188`, \"hub restart for an update, with a real project server > brings back a held loop and a queued task, and runs both in order\". `expect(resumed).toContain(\"--loop\")` got `['work','--task=queued-task',…]`: the queued task's run was logged before the resumed loop's. Seen on main run 50165405006 (646f03d66) and #1226's run 50203162394 (4bdacb07a); passed on main 3ca256f14.\n\nLikely cause (from reading the code, not yet reproduced):\n- The test hub uses `limits: { maxSessions: 4, memoryFloorBytes: 0 }`, so both restored entries are admitted in one drain.\n- The hub dispatches them one at a time in queue order: `AdmissionGate.drain` (`packages/web/src/hub/admission.ts` ~810) shifts an entry, awaits `options.start(entry)` = `Hub.startQueuedExecution` (`hub.ts` ~745), which awaits the project server's `POST /api/hench/execute` response (the server answers once it has spawned the run), logs `[hub] admission: started queued <project>/<task>`, and only then shifts the next. `requeueHeld` puts the resume at the head and `beginRestore` keeps the handed-over order, so the hub's order is loop first, then the queued task.\n- But the test reads `FAKE_NDX_LOG`, which each fake `ndx work` (FAKE_NDX) appends to at its own process start. Both children are alive at once, so the log order is a race between two Node process startups.\n\nWork:\n1. Confirm the cause first: reproduce with local repeats (and, if useful, a delay at the top of FAKE_NDX for the loop's child) and confirm the hub dispatches the two runs sequentially in queue order.\n2. Make the test observe the hub's dispatch order: e.g. the order of the hub's `started queued` log lines (startHub may take a log sink), the order of its queue/admission change events, or a sequence stamp the hub or server passes to each spawned run. Prefer an existing seam over a new product hook; if a hook is needed it must be minimal and tested.\n3. If the hub can really dispatch out of order, that is a product bug: stop and report it instead of changing the test.\n\nDo not lower `maxSessions` to force serial start, do not raise any timeout, do not skip or delete any assertion. The fixture is v1 (`.rex/prd.md`); leave it as is."
acceptanceCriteria:
  - "The test asserts the order in which the hub dispatched the two runs, not the order their child processes started"
  - "Every current assertion stays and none is loosened: the loop resumes first, unpinned (no --task=), still --loop and still --queue-only; then the queued task, pinned (--task=queued-task) and not --queue-only; the hub queue ends empty"
  - "Fail-first: with the hub's resume-to-head ordering broken on purpose (e.g. requeueHeld appending instead of unshifting), the test fails; restored, it passes"
  - "About 30 consecutive local runs of hub-update-restart.test.ts pass"
  - "No timeout is raised, no test is skipped or removed, and maxSessions is not lowered to force the order"
  - "A patch changeset for @n-dx/web only if product code changes"
priority: "high"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "web"
  - "hub"
  - "flaky-test"
  - "test"
---

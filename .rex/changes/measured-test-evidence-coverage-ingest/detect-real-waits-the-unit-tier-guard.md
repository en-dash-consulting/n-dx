---
id: "9520dce2-debc-482f-a8b1-15768d5a10e0"
type: "task"
title: "Detect real waits the unit-tier guard misses"
slug: "detect-real-waits-the-unit-tier-guard"
summary: "Some unit tests wait for real time without the test rules noticing, which makes them slow and unreliable. Catch every such wait, and stop flagging tests that only use fake timers."
description: "Two review threads on #1207 were left for this change: https://github.com/en-dash-consulting/n-dx/pull/1207#discussion_r5024435265 and https://github.com/en-dash-consulting/n-dx/pull/1207#discussion_r5024435299.\n\nThe guard (tests/unit-tier-guard.mjs) tracks only a timer whose callback is the promise's own resolve, and the static scan (tests/unit-tier-wait-scan.mjs, findPromiseWaits) reads only the test file's text.\n\nMissed: waits in product code or a helper (sleepSync, a wrapped sleep); setTimeout with a statement before the resolve; an async callback; a nested generic on Promise; setInterval; a named callback. Two unit tests wait today: packages/llm-client/tests/unit/credential-store.test.ts (lockTimeoutMs: 100, about 125 ms) and packages/hench/tests/unit/process/validation-slot.test.ts (AbortSignal.timeout(300), about 309 ms).\n\nFlagged wrongly: a promise around setTimeout under vi.useFakeTimers(), and one inside vi.fn. A sleeps row held only by such a flag never goes stale. The kept-handle exemption also accepts a clearTimeout of the same name in another function.\n\nA time budget per test, measured in the guard's afterEach, would replace most of the scan. It depends on machine load, so set the limit from measurements."
acceptanceCriteria:
  - "A unit test that waits in real time fails without a register row, whether the wait is in the test, a helper or product code"
  - "credential-store.test.ts and validation-slot.test.ts no longer wait in real time in the unit tier, or sit in the integration tier"
  - "A test that uses only fake timers is not reported"
  - "No unit test fails for a slow machine alone: the limit and the measurements behind it are recorded in TESTING.md"
priority: "low"
source: "review of #1207"
---

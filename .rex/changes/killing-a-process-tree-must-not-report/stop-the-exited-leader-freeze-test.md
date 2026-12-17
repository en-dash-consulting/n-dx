---
id: "1398c7d0-5774-424c-a11f-120557dbced5"
type: "task"
title: "Stop the exited-leader freeze test from checking the worker before macOS finishes removing it"
slug: "stop-the-exited-leader-freeze-test"
shortTitle: "Fix flaky exited-leader freeze test"
summary: "One of this change's own tests sometimes fails on a busy Mac because it checks that a stopped process is gone a moment too early. This makes it wait briefly for the process to disappear, so it only fails when the process really keeps running."
description: "Test-only fix in `packages/llm-client/tests/integration/exec-exited-leader-tree-kill.test.ts`. Approved by the user.\n\nSymptom: the freeze case (\"exec timeout after the shell exited — freeze-verify-kill (BETA) > kills the worker and reports the kill as not complete\") fails at its last line, `expect(isAlive(pid!)).toBe(false)` (about line 93), under load.\n- At 5759e8cfd, with only the freeze case running six vitest processes at a time for 8 rounds, it failed 27 of 48 runs, every one at that line.\n- The earlier assertions (`treeKill` `{ complete: false, leaderExited: true }`, stdout \"tick 1\") pass, so the group was signalled.\n\nCause, confirmed with a scratch script: on macOS a SIGKILLed process leaves its process group before its pid stops answering `kill(pid, 0)`; `ps` shows it as `E` (exiting). `waitForGroupExit` returns as soon as `kill(-pgid, 0)` fails, so the kill can resolve while the worker's pid still answers. The test's comment (\"a zombie still answers that probe, so the worker is gone and reaped by now\") is wrong. The production code is correct: the worker was killed and is exiting. Do not change `packages/llm-client/src/`.\n\nChange (test file only, both cases share the code):\n- Before the final assertion, wait a short, bounded time for the pid to stop answering: poll `isAlive(pid)` every few tens of ms up to a fixed bound (a couple of seconds at most), then assert `expect(isAlive(pid!)).toBe(false)` exactly as now. If the pid never goes, the test must still fail. Do not loosen or remove any assertion, do not raise the test's own timeout (`TEST_BUDGET_MS`), and do not add retries.\n- Replace the wrong comment with an accurate one: a killed process leaves its group before its pid stops answering, so the kill resolving does not mean the pid is gone; wait briefly for the exit to finish.\n- If the bound counts as a wall-clock wait under the repo's inventory policy (`tests/wall-clock-assertion-inventory.md` and its policy test), add the row it requires.\n\nProof: the freeze case run six at a time for 8 rounds (48 runs) must show 0 failures after the change."
acceptanceCriteria:
  - "The freeze case waits a short fixed bound for the worker pid to stop answering, then asserts isAlive(pid) is false exactly as before; a pid that never goes still fails the test"
  - "The wrong zombie comment is replaced with the macOS exiting-process explanation"
  - "Only the test file (and an inventory row if a policy test requires one) changes; no source change, no raised timeout, no loosened or removed assertion"
  - "Under parallel load (six at a time, 48 runs) the freeze case shows 0 failures"
priority: "high"
tags:
  - "flaky-test"
  - "process-tree"
source: "Found while verifying 3a0df971 for en-dash-consulting/n-dx#1209"
---

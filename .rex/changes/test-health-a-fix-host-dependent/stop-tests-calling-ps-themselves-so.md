---
id: "bbfb3daf-966f-4e36-98d4-b336a9c0225c"
type: "task"
title: "Stop tests calling `ps` themselves, so they run where `ps` is refused"
slug: "stop-tests-calling-ps-themselves-so"
shortTitle: "Stop tests calling ps themselves"
summary: "A few tests run a system command to inspect processes, and that command is refused inside the sandbox the test gate uses, so they fail there for a reason unrelated to the code. This changes those tests to check the same thing another way."
description: "macOS refuses `ps` inside any sandbox because it is a setuid program. Some tests call `ps` themselves to check process state, and fail inside hench's gate sandbox for that reason alone.\n\nKnown call sites, to be confirmed by a search when the task runs:\n- `packages/hench/tests/integration/test-gate.test.ts` (around line 240) runs `ps -o pgid=` to check that the recorded child leads its process group. It needs the group, so `process.kill(pid, 0)` is not an exact replacement; `process.kill(-pid, 0)` succeeds only if that group exists and may serve.\n- `tests/integration/exec-interrupt-forwarding.test.js` (around line 154) calls `ps` itself.\n- One sourcevision test reported by an earlier count, not yet located.\n\nOut of scope: the two failures in `packages/hench/tests/integration/test-gate-kill-tree.test.ts`. Those already check with `process.kill(pid, 0)` and fail because product code in `packages/llm-client/src/process-tree.ts` cannot read the process table when `ps` is refused. They are right to fail and are tracked by a separate change. Do not weaken, skip or rewrite them here.\n\nEach replacement must check the same fact the `ps` call checked. If a test cannot check it without `ps`, leave it as it is and name it in the closing note.\n\nRun every test in the foreground, never wait on a background command, and commit before starting a long suite. Run the files you change plus `tests/e2e/cli-dev.test.js` and `tests/integration/scheduler-startup.test.js`, not the full suites. No changeset, because nothing that ships changes."
acceptanceCriteria:
  - "A search of every test file for a direct `ps` call is in the closing note, with each call site listed as replaced or left with the reason"
  - "Each replaced check asserts the same fact as before: for the process-group check, that the recorded child leads a live process group"
  - "With `ps` refused, the replaced tests pass, and they still pass where `ps` is allowed, on Linux, macOS and Windows CI"
  - "The two `test-gate-kill-tree` tests are unchanged and are named in the closing note as failing for the product reason"
  - "No product source file is changed by this task"
priority: "medium"
tags:
  - "testing"
  - "hermetic"
source: "ndx-capture"
---

---
id: "12803025-c6d4-465b-8771-1aeabdd1f8f3"
type: "task"
title: "Give test workers an empty temporary CODEX_HOME so no test reads the real ~/.codex"
slug: "give-test-workers-an-empty-temporary"
shortTitle: "Stop tests reading the real ~/.codex"
summary: "The test setup clears a setting that tells tools where the Codex folder is, so tests quietly fall back to the developer's real one. Where that folder cannot be read, well over a hundred tests fail for a reason unrelated to the code. This gives every test worker its own empty folder instead."
description: "Cause: the hermetic harness (`tests/hermetic-harness.mjs`, `clearSessionEnv()`) deletes `CODEX_HOME`, as the older `tests/setup-session-env.js` did. With it unset, `packages/llm-client/src/codex-user-config.ts` falls back to `~/.codex`, returns undefined only for ENOENT/ENOTDIR and rethrows any other read error. Inside hench's sandbox the read of `~/.codex` is refused, so the tests fail. Measured with `~/.codex` blocked: 46 failures in llm-client and 92 to 93 in hench, the same on the stack base and on this change's branch.\n\nFix: in the harness's worker environment, point `CODEX_HOME` at an empty temporary folder, one per worker, removed on exit, following `installNdxHome()` in the same file. Product code and the sandbox stay as they are. `tests/setup-session-env.js` is no longer loaded by any suite, so a fix there does nothing.\n\nCheck that spawned CLIs, which already get a temporary home from `hermeticEnv()`, do not end up with the worker's `CODEX_HOME` where a test expects its own, and that every suite loads the harness, `graview-face` included.\n\nOrder: the first task after this branch takes the stack base, before the unit-tier guard task, because it decides whether later gates can pass.\n\nA separate Codex PR stack may address the same cause in product code; if that lands first, this task keeps only what the test harness still needs and says so when it closes."
acceptanceCriteria:
  - "The hermetic harness sets `CODEX_HOME` to an empty temporary folder per test worker and removes it when the worker exits"
  - "With `~/.codex` unreadable, the failures it caused are gone from the llm-client and hench suites, and the task's closing note gives the failure counts before and after"
  - "Tests that set their own `CODEX_HOME` still pass, and a spawned CLI gets the `CODEX_HOME` its test intends"
  - "A test alongside the harness's own tests proves no test worker resolves the Codex config path under the real home folder"
  - "Every package suite that loads the harness is listed in the closing note, and any suite that does not load it, `graview-face` included, is either wired to it or named with the reason"
  - "No product source file and no sandbox profile is changed by this task"
priority: "high"
tags:
  - "testing"
  - "hermetic"
source: "ndx-capture"
---

---
id: "5b415749-64cd-4082-857e-75e0888dd330"
type: "task"
title: "The Windows exited-child integration test's worker must outlive its parent's job"
slug: "the-windows-exited-child-integration"
shortTitle: "Windows exited-child test worker outlives parent job"
summary: "A Windows test meant to check a leftover background process could pass or fail without testing that case, because Windows ends the process together with its parent; starting it detached keeps it alive as the test needs."
description: "`packages/llm-client/tests/integration/exec-exited-child-output-open-windows.test.ts` spawns its worker from a `node -e` parent with `{ stdio: 'inherit' }` and `.unref()`. On native Windows a non-detached child goes into the parent's libuv job (KILL_ON_JOB_CLOSE, see Node 22 `deps/uv/src/win/process.c`), so the worker dies when the parent exits and the pipe closes before the timeout; the test then fails at `exitCode` or never reaches the `exitedWithOutputOpen` branch. The sibling `exec-timeout-tree-kill.test.ts` documents the same job behaviour.\n\nFix (test only): spawn the worker with `detached: true` while keeping `stdio: 'inherit'`, `.unref()` and the pid-file cleanup in `afterEach`. Update the test's comment to say why `detached` is needed on native Windows. No source change, no timeout raised, no assertion weakened. The macOS/Linux run of this test (Windows branch selected via `_platform`) must still pass; the native-Windows proof comes from Windows CI on #1217."
acceptanceCriteria:
  - "The worker is spawned with detached: true, inherited stdio and unref, and is still cleaned up by pid"
  - "The test's comment explains the Windows job behaviour that makes detached necessary"
  - "The test passes locally with the Windows branch selected, with no assertion weakened and no timeout raised"
priority: "high"
source: "Codex review of #1217 (review 6383547445), comment 4955957349"
---

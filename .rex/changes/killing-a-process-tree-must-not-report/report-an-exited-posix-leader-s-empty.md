---
id: "5e1febae-ad5a-425d-889b-0e4fa90a3fa9"
type: "task"
title: "Report an exited POSIX leader's empty group as incomplete while its output is still open"
slug: "report-an-exited-posix-leader-s-empty"
shortTitle: "Empty exited group with open output is incomplete"
summary: "When a command has exited but something it started still holds its output, a stop that finds nothing to signal must say it may have missed a process, instead of claiming everything was stopped."
description: "`stopExitedLeaderGroup` in `packages/llm-client/src/process-tree.ts` returns `notNeeded()` (complete: true) whenever the exited leader's process group is empty, even when `exec` passed `outputStillOpen` (its `!closed`). A worker started with `{ detached: true, stdio: \"inherit\" }` and `.unref()` is in a group of its own, so the probe finds nothing, the kill reports complete with no warning, and the worker keeps writing to the caller's pipe after the caller resumes. The function's own doc says it is never complete.\n\nFix: pass `outputStillOpen` into the POSIX exited-leader path. Empty group + output open → an incomplete result (`complete: false`) whose `describeIncompleteTreeKill` wording says no process was signalled (like Windows' `exitedWithOutputOpen`; reuse that flag if its wording fits POSIX, or add a distinct one — the wording must not say \"signalled\"). Empty group + output closed → plain `notNeeded()` as now. A non-empty group keeps its current behaviour (signal, `leaderExited`). Do not reuse `leaderExited`'s \"they were signalled\" wording for the empty case. Update the doc comments on `stopExitedLeaderGroup` and `terminateProcessTree` to match, and correct the related changeset wording (patch, `@n-dx/llm-client`).\n\nTest: in `packages/llm-client/tests/integration/exec-exited-leader-tree-kill.test.ts`, add a case (both freeze policies) where the shell/node parent starts a worker with `detached: true`, inherited stdio and `.unref()`, then exits. Expect `treeKill.complete === false`, a non-null warning that does not contain \"signalled\", and clean up the worker by pid. Add unit cases in `tests/unit/process-tree.test.ts` for empty group with output open (incomplete) and with output closed (not-needed). The new tests must fail without the fix. Do not raise any timeout or weaken an existing test."
acceptanceCriteria:
  - "An exited POSIX group leader whose group is empty, with output still open, resolves complete: false and a warning that names no signal"
  - "The same case with output closed still resolves not-needed and complete"
  - "The exited-leader integration test covers a detached worker with inherited stdio under both freeze policies, and fails without the fix"
  - "Unit tests pin both the open and closed empty-group cases"
  - "Doc comments and changeset wording match the behaviour"
priority: "high"
source: "Codex review of #1217 (review 6383547445), comment 4955957323"
---

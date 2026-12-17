---
id: "c4d0f59d-dce3-4e9b-b37b-cd614ab25e55"
type: "change"
title: "Close a hench run's log and events file on every exit path"
slug: "close-a-hench-run-s-log-and-events"
shortTitle: "Close hench run log and events on every exit path"
summary: "When a hench run fails early, before its normal wrap-up, its log and event files stay open until the next run starts. This makes every way a run can end close them, so the log is complete and nothing is left open."
intent: "Found while fixing #1208 (change 3528b820). `initRunRecord` opens the run's events file and run log; only `finalizeRun`, or the next `initRunRecord`, closes them. In real runs a throw can skip `finalizeRun`: the ~560 lines of awaited setup between `initRunRecord` (cli-loop.ts ~2787) and the loop's `try` (~3349); the same gap in the API loops in loop.ts between `initApiRunRecord` and each `try` (~998→1023, ~2062→2158); the gate-only retry before its `finalizeRun`; and an early throw inside `finalizeRun`, which closes the files only at its end (shared.ts ~4665). The writers stay referenced from module state, so there is no GC error in a real process, but the fds stay open until the next run or exit, the events file gets no `run_finished` line, and the run log is not ended. This changes run behaviour on error paths. Decided overnight by the top-level hub on the user's delegation (overnight-judgement-calls.md, 2026-12-16); low priority; run only with the user's yes."
touches:
  - "a6a5ac6a-ca47-435e-8749-91505acad43f"
priority: "low"
discoveredFrom: {"item":"3528b820-6865-4a5f-8949-e557b46f97c6"}
tags:
  - "hench"
  - "run-lifecycle"
---

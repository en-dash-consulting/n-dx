---
id: "c1497b81-bb66-41fa-bd34-745569a8f119"
type: "task"
title: "End the run's events file and run log when a hench run throws before or inside finalizeRun"
slug: "end-the-run-s-events-file-and-run-log"
summary: "Makes a hench run close its log and event files even when it fails early, and adds tests that prove each failure path closes them."
description: "Close the run's events file and run log on every exit path after `initRunRecord`: (1) a throw in cli-loop.ts between `initRunRecord` and the loop's `try`; (2) the same gap in each API loop in loop.ts between `initApiRunRecord` and its `try`, and the gate-only retry path before `finalizeRun`; (3) a throw inside `finalizeRun` before it reaches `closeActiveRunEvents()`/`endRunLog`. Prefer one small exported close in shared.ts (also reused by `beginRunLog`'s stale-log cleanup) called from a `finally`, over duplicating cleanup. Keep run outcomes, statuses and commits unchanged apart from the files being closed. Ask before changing anything else about how a failed run is recorded.\n\nBlocked on the user's yes: this changes how a real hench run behaves on its error paths, so it runs only once the user approves it. Unblock by setting this task back to pending when they do."
acceptanceCriteria:
  - "After a throw between initRunRecord and cli-loop's try, the run's events file and run log are closed when the loop returns or throws"
  - "The same holds for each API loop's gap between initApiRunRecord and its try, and for the gate-only retry path"
  - "A throw inside finalizeRun before its close still closes both files"
  - "Each of these paths has a test that fails without the fix (checked by reverting the fix)"
  - "Run statuses, failure reasons and commits on these paths are otherwise unchanged; the full hench suite passes"
priority: "low"
tags:
  - "hench"
  - "run-lifecycle"
---

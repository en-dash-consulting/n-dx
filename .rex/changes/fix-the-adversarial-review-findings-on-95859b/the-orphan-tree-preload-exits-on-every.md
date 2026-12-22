---
id: "c1c8cc27-f325-4be5-bc97-1532b1064af4"
type: "task"
title: "The orphan-tree preload exits on every stop signal, so a regression in analyze's stop handler passes the teardown test"
slug: "the-orphan-tree-preload-exits-on-every"
shortTitle: "Preload backstop masks stop-handler regressions"
description: "Verdict: should-fix. Severity medium (a test that does not protect the behaviour it names). Introduced by #1221.\n\nTrigger (POSIX): change installStopHandlers (packages/sourcevision/src/cli/commands/analyze.ts) so the handler no longer exits, or exits only after async cleanup. The parent watchdog's self-SIGTERM still ends the process through the preload's backstop, which always schedules setImmediate(() => realExit(128 + signal)), and server-teardown-children.test.ts passes. Its header claims a tool that outlives its own stop signal is caught; the preload comment and PR body say the backstop fires only when no other handler does. No such check exists.\n\nEvidence: packages/web/tests/fixtures/orphan-tree/preload.mjs (the SIGTERM/SIGINT listener), server-teardown-children.test.ts header.\n\nFix: (a, recommended) in the backstop, return early when process.listenerCount(signal) > 1 at signal time: analyze's once-wrapper is still registered while the preload's listener (registered first) runs, so the backstop then fires only after analyze has removed its handlers. A non-exiting handler surfaces as `stand-ins still connected: ['sourcevision']`, and stopSurvivors still prevents a leak. One line. (b) keep the code and correct the comments to say the backstop exits regardless, giving up the coverage."
acceptanceCriteria:
  - "The preload's backstop does not exit while another listener for the same signal is registered"
  - "With analyze's stop handler changed to not exit, server-teardown-children.test.ts fails on POSIX naming the sourcevision stand-in"
priority: "medium"
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
source: "ndx-adversarial-review"
---

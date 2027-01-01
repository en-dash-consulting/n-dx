---
id: "be3ca862-8fb4-4a0e-985d-5728f343a652"
type: "task"
title: "Stop a Codex reviewer that is interrupted while it starts"
slug: "stop-a-codex-reviewer-that-is"
summary: "Pressing Ctrl-C stops every quick reviewer, also in the moment before its process has started, and hench never points at a report file that was not written."
description: "Found by the second real run of the quick reviewers on this pull request's own diff (2026-12-30, 3 of 3 usable, $1.10, 69 seconds). All three reported the first one.\n\n**1. Codex misses an early interrupt.** `spawnOnce` in packages/llm-client/src/codex-cli-provider.ts checks `request.signal.aborted` once at the top, then waits for `resolveCodexCliEffort` and, for a writable sandbox, `assertCodexScratchEnvironment`. It adds its abort listener only after the process has started. An interrupt during those waits has already fired, so the listener never runs, and the reviewer goes on until it ends or reaches the session limit. Check the signal again right before the process starts, with no wait in between. The Claude provider has no such gap.\n\n**2. A path to a file that does not exist.** When the reviewers found nothing, no report is written, but `hench review pending <run>` still prints `Quick review record: .hench/reviews/<run-id>-quick.json`, and `--format=json` gives the same `reportPath`. Name the run record there instead, and leave `reportPath` out.\n\nNot worth fixing: in a repository without a single commit the step reports that it could not collect the diff. That is true, and the task goes on."
acceptanceCriteria:
  - "A Codex call whose signal fires while the call is being set up starts no codex process and ends as aborted, in a test that fails on the code before this change"
  - "When the quick reviewers found nothing, hench review pending says so and names no report file, in text and in JSON"
priority: "high"
tags:
  - "quick-review"
  - "pr-2"
source: "ndx-capture"
blockedBy:
  - "f81a26ba-b013-4f38-aaf9-bd0edf743c44"
---

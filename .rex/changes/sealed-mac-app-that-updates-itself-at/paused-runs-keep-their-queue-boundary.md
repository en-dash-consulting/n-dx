---
id: "3a1413f4-3bd1-4eaf-ae06-cd39ee2db4f6"
type: "task"
title: "Paused runs keep their queue boundary, reach the hub reliably, and stay stopped after Stop"
slug: "paused-runs-keep-their-queue-boundary"
shortTitle: "Paused runs resume correctly across an update"
summary: "Fixes three review findings in how dashboard runs paused for an update are handed to the hub and resumed: a stopped loop must not run again, a queue-only run must stay queue-only, and a hand-over lost in transit must not be forgotten."
description: "Review of #1206 (threads on packages/web/src/server/routes-hench.ts).\n\n1. Stop after the sweep (review comment 4940547926): when the hub has already queued a paused run's resume and Stop succeeds (`held-removed`), the resume must not survive. `restoreProject` on the new server recreates the deleted record from the hub queue today. Remove the queued resume from the hub's queue when Stop succeeds, or reconcile with the server before the handover is written. Cover Stop after the sweep and before restart.\n\n2. queueOnly boundary (comment 4940547933): a run started with `queueOnly: true` and paused resumes as `--iterations=N --require-unblocked` without `--queue-only`, so hench can select unrelated PRD work. Carry `queueOnly` through the held request, the admission queue, the handover and `judgeResume`, including when only one iteration remains (single mode). The resumed command stops when the planned queue has no runnable item.\n\n3. Acknowledged delivery (comment 4940547956): `takeHeldExecutions` marks a run taken before the response reaches the hub; a dropped response loses it (`queued: 0`, `dropped: 0`, `pausedRuns` already zero). Make delivery retryable with a stable run id, mark taken only on the hub's acknowledgment after enqueue (idempotent on the hub side), and keep unacknowledged runs counted so the hub does not read quiet."
acceptanceCriteria:
  - "A paused loop stopped after the hub's sweep and before the update restart does not run again on the new server; a test covers that order with the real hub and project-server restart path or its existing fixture"
  - "A queueOnly run paused mid-way resumes with --queue-only (also as a single run when one task is left), and a test shows it stops when the planned queue has no runnable item"
  - "A paused run whose hand-over response is lost is offered again and queued exactly once; until the hub acknowledges it, live-work does not read quiet; tests cover a dropped response and a repeated delivery"
  - "Scoped web and hub tests pass"
priority: "high"
run: {"tier":"heavy","models":{"claude":"claude-opus-5-5"},"permissionMode":"acceptEdits","skipTestGate":true}
tags:
  - "desktop"
  - "hub"
  - "review-1206"
---

---
id: "29c8f5a8-abc1-4817-864a-f12d7286ffae"
type: "task"
title: "Stopping the hub for an update refuses an unidentified hub, cancels an abandoned hand-over, and reads quiet and the hold file safely"
slug: "stopping-the-hub-for-an-update-refuses"
shortTitle: "Safer hub stop, hand-over and quiet reading"
summary: "Fixes four review findings where an update could replace the app under a running hub, run the same task twice, read the hub as quiet while a request was in flight, or wipe a running hub's hold when a second hub failed to start."
description: "Review of #1206, first review (2026-12-16 03:53 UTC) and second review (2026-12-16 04:38 UTC, comments 4940860149 and 4940860155). Folded in by the top-level hub's overnight call; see overnight-judgement-calls.md.\n\n1. Unverified listener vs absent hub (first review, comment 4940547943, packages/core/web.js `stopHubForUpdate`): with `lsof` unavailable, `findOwnRunningHub` returns null and the command prints \"No n-dx hub is running\" and exits 0 while health still answers with the recorded pid. Desktop reads 0 as `stopped` and installs under the live hub. Refuse (non-zero, not 0) when the recorded hub process is alive or the target port is occupied and the hub's identity cannot be verified. Keep exit 0 only for a confirmed absence (no live recorded pid and the port free).\n\n2. Abandoned hand-over (first review, comment 4940547961, packages/web/src/hub/admission.ts): if the stop process exits after the hub writes the update hand-over but before SIGTERM, the hold's release or expiry unseals the hub and drains the queue while the hand-over file stays valid for 30 minutes; a restart on the same port replays the same task. When the seal lapses or is released without a shutdown, invalidate this hub's pending update hand-over before draining. Keep it on a successful shutdown.\n\n3. Forwarding counted before the poll (second review, comment 4940860149, packages/web/src/hub/live-work.ts): `forwarding` is read only after every project has answered, so a POST that passed the proxy just before the seal can reach project A after A reported idle and finish before the read; the hub then reads quiet and an MCP request loses its active-session protection. Capture the forwarding count before polling the projects, as is done for `startsInFlight`, and require a fresh idle sample (do not report quiet) if either count was nonzero at the start or the end. Note: task 3a1413f4 already edited live-work.ts; build on it.\n\n4. Hold file cleared only after listen (second review, comment 4940860155, packages/web/src/hub/hub.ts): the Hub constructor calls `writeHoldFile(null)` before `server.listen`, so a second start against the same home and port deletes the live hub's hold file even when it then fails with EADDRINUSE; the live hub's project servers and hench children stop seeing the hold until renewal. Move the stale-file cleanup after the listener is bound."
acceptanceCriteria:
  - "ndx hub stop --for-update exits non-zero and stops nothing when the recorded hub pid is alive or the port is taken but identity cannot be verified (test simulates lsof missing); it still exits 0 when the hub is confirmed absent"
  - "After a hand-over is written, releasing or expiring the seal without a shutdown invalidates that hub's hand-over before any queued request runs; a restart on the same port does not replay it (test)"
  - "A successful shutdown still leaves the hand-over for the next hub (existing tests pass)"
  - "Second review, finding 2: a request forwarded while the projects are being polled keeps live-work from reading quiet; a test with two project readers, ordered as in the review, fails without the fix and passes with it"
  - "Second review, finding 3: a second hub start on the same home and port that fails with EADDRINUSE leaves the live hub's hold file in place; a test with an active hold fails without the fix and passes with it"
  - "The completion summary names both reviews and each finding it addresses"
  - "Scoped core CLI and hub tests pass"
priority: "high"
run: {"tier":"heavy","models":{"claude":"claude-opus-5-5"},"permissionMode":"acceptEdits","skipTestGate":true}
tags:
  - "desktop"
  - "hub"
  - "review-1206"
---

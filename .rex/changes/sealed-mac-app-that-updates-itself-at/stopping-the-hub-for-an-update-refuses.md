---
id: "29c8f5a8-abc1-4817-864a-f12d7286ffae"
type: "task"
title: "Stopping the hub for an update refuses an unidentified hub and cancels an abandoned hand-over"
slug: "stopping-the-hub-for-an-update-refuses"
shortTitle: "Safer hub stop and hand-over for updates"
summary: "Fixes two review findings where an update could replace the app under a hub that is still running, or run the same task twice after an update was abandoned."
description: "Review of #1206.\n\n1. Unverified listener vs absent hub (comment 4940547943, packages/core/web.js `stopHubForUpdate`): with `lsof` unavailable, `findOwnRunningHub` returns null and the command prints \"No n-dx hub is running\" and exits 0 while health still answers with the recorded pid. Desktop reads 0 as `stopped` and installs under the live hub. Refuse (non-zero, not 0) when the recorded hub process is alive or the target port is occupied and the hub's identity cannot be verified. Keep exit 0 only for a confirmed absence (no live recorded pid and the port free).\n\n2. Abandoned hand-over (comment 4940547961, packages/web/src/hub/admission.ts): if the stop process exits after the hub writes the update hand-over but before SIGTERM, the hold's release or expiry unseals the hub and drains the queue while the hand-over file stays valid for 30 minutes; a restart on the same port replays the same task. When the seal lapses or is released without a shutdown, invalidate this hub's pending update hand-over before draining. Keep it on a successful shutdown."
acceptanceCriteria:
  - "ndx hub stop --for-update exits non-zero and stops nothing when the recorded hub pid is alive or the port is taken but identity cannot be verified (test simulates lsof missing); it still exits 0 when the hub is confirmed absent"
  - "After a hand-over is written, releasing or expiring the seal without a shutdown invalidates that hub's hand-over before any queued request runs; a restart on the same port does not replay it (test)"
  - "A successful shutdown still leaves the hand-over for the next hub (existing tests pass)"
  - "Scoped core CLI and hub tests pass"
priority: "high"
run: {"tier":"heavy","models":{"claude":"claude-opus-5-5"},"permissionMode":"acceptEdits","skipTestGate":true}
tags:
  - "desktop"
  - "hub"
  - "review-1206"
---

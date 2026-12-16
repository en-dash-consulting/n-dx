---
id: "5a78d492-804b-4e5e-81bf-ce4d17707711"
type: "task"
title: "The hub keeps paused loops across a project server restart, counts Sidecar turns as work, and finishes a plain replacement hand-over"
slug: "the-hub-keeps-paused-loops-across-a"
shortTitle: "Hub hand-over survives restarts and slow servers"
summary: "Makes the hub's bookkeeping around updates hold up when a project server restarts, when a Sidecar conversation is mid-request, and when someone restarts the hub with ndx start, so no paused work or signed-in session is lost silently."
description: "Third-pass review of #1206, findings 4, 7 and 12. Runs after the held-run correctness task (96182bc0), which touches the same admission, hub and proxy files; build on its result.\n\n4 (Medium). The project server keeps `heldExecutions` in memory only (routes-hench.ts). A server the hub respawns from `healthCheck` (packages/web/src/hub/children.ts) answers `held/take` with `holding: []`, and `forgetStoppedHeld` (hub/admission.ts) then removes the queued resumes as \"stopped while paused\" (or the replay gets 410 and is discarded). The loop's remaining tasks never run, nothing appears in `dropped`, and the log gives the wrong reason. Fix: the server answers `held/take` with a per-process instance id (random at startup); the hub remembers the last id per project, and when it changes it does not treat missing entries as stopped: it records that project's queued resumes as dropped with the reason that the project server restarted and its paused runs were lost (the minimum), rather than forgetting them as stopped. Do not invent persistence of held runs.\n\n7 (Medium). packages/web/src/hub/proxy.ts calls `hub.beginForward()` only for `decision.kind === \"proxy\"`. A `hub-session` POST that passes `refuseWhileSealed` and is still being read or forwarded is not counted, so the hub can read quiet, hand over and be stopped while that turn is in flight. Fix: count non-read `hub-session` requests too (`(decision.kind === \"proxy\" || decision.kind === \"hub-session\") && !isReadMethod(req)`). Test with live-work: a hub-session POST held open keeps the hub from reading quiet.\n\n12 (Low, regression in this PR). On main a plain `ndx start` hub replacement hand-over wrote sessions only. Now `Hub.handOver` always runs `sweepHeldExecutions` and `collectPausedEpicRuns`, which can take several seconds per slow project, while packages/core/web.js still sends the plain replacement's `POST /api/hub/handover` with `PROBE_TIMEOUT_MS` (1.5 s) and then SIGTERMs, losing the sessions. Fix: core waits for the plain replacement's hand-over as long as the update path does (`HUB_HANDOVER_TIMEOUT_MS`), so held runs are still swept before the project servers stop; keep skipping cleanly when the old hub answers 404. Add a test with a slow project server that the sessions are still handed over.\n\nTests fail first for each. Changesets (patch, user-readable): @n-dx/web and @n-dx/core. Never use port 3117 or the user's NDX_HOME in tests; required tests cli-dev and scheduler-startup must pass."
acceptanceCriteria:
  - "held/take carries a per-process instance id, and a changed id makes the hub record that project's queued resumes as dropped with a server-restart reason instead of forgetting them as stopped"
  - "Non-read hub-session requests are counted in forwarding, so live work is not quiet while one is in flight"
  - "A plain ndx start replacement waits for the old hub's hand-over as long as the update path does, and sessions survive a slow project server"
  - "Each fix has a test that fails before it; changesets for @n-dx/web and @n-dx/core"
priority: "high"
tags:
  - "desktop"
  - "hub"
  - "web"
  - "core"
blockedBy:
  - "96182bc0-5793-401e-b315-0d73f1448bcb"
---

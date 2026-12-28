---
id: "a776c7ee-25ec-4615-a7c3-b4b2dbe47361"
type: "task"
title: "Paused runs on a withheld server are lost or block an update, and its replacement is not always retried"
slug: "paused-runs-on-a-withheld-server-are"
shortTitle: "Withheld server's paused runs"
summary: "Runs paused on an old server that is waiting to be replaced are handed on like any others, and that server is replaced as soon as the hub can do it."
description: "A withheld server reports no port (ProjectSupervisor.status()), so nothing is routed to it. Two parts of packages/web/src/hub still read that hidden port, or return before reaching the retry.\n\nPart 1, paused runs. collectPausedEpicRuns() and sweepHeldExecutions() in hub.ts go through listProjects(), so a withheld project is skipped with no error:\n- Its paused epic-by-epic runs are left out of an update's hand-over (reproduced: the export route is never asked and the result is an empty list, where a server that cannot be read gives null and refuses the hand-over).\n- Once a hold ends without an update, those runs are never told to resume.\n- Its held loops are never taken into the hub's queue, so the live-work answer keeps counting pausedRuns and the update is refused until the server is replaced.\nFix: ask the server on its real port (workViews()) in both places. This is the hub managing work already on that server, not routing a client's request, so say that where workViews() and workPort() are documented. Everything that routes requests or starts new work stays on listProjects().\nA queued run whose project is withheld is still not started on the old server. When the queue then drops it, keep the project's pending-replacement reason on the dropped entry instead of \"Its project is no longer served by the hub.\"\n\nPart 2, the retry. When attach's probe fails and the hub has no n-dx binary, spawnAndWait() leaves the internal state \"stopped\" with the pid, port and marker still on the record. status() then says the hub tries to replace the server at each health check, but healthCheck() returns on \"stopped\" before it reaches the withheld branch, so it never does, even once the binary is back (reproduced with ndxBinOf answering \"\" at attach and a real entry later).\nFix: check for a withheld server before that early return. Keep every existing rule on what may be signalled. A server stopped on request is not withheld and must not be restarted.\n\nScope: packages/web/src/hub and its tests. Do not skip, weaken or delete a test, change an existing assertion to suit the new code, or raise a timeout. Every decoy process a test signals must be one that test spawned. Update .changeset/hub-adopted-pid-guard.md where its wording stops being true; do not add a second changeset for this unreleased fix."
acceptanceCriteria:
  - "A test shows a withheld server's paused epic-by-epic runs are in the hand-over; it fails on the code before this task"
  - "A test shows that, with no hold in force, a withheld server is asked to resume its paused epic-by-epic runs; it fails on the code before this task"
  - "A test shows a withheld server's held loops are taken into the queue; it fails on the code before this task"
  - "A test shows a queued run for a withheld project is never sent to the old server, and its dropped entry gives the pending-replacement reason"
  - "A test shows that a withheld record whose server does not answer, attached while the hub has no binary, gets a server from the hub's own entry on a health check once the binary is there, with the marker cleared; it fails on the code before this task"
  - "A project stopped on request is not started again by a health check"
priority: "critical"
tags:
  - "pr-review"
source: "pr-review"
---

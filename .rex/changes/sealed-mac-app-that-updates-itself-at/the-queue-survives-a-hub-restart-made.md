---
id: "3656843a-1468-42e7-b289-6b3e3b5e4ee3"
type: "task"
title: "The queue survives a hub restart made for an update"
slug: "the-queue-survives-a-hub-restart-made"
shortTitle: "Queue survives a restart"
summary: "Waiting and paused work is handed to the new version, so nothing has to be started again by hand."
description: "The admission queue lives in memory, so restarting the hub loses it. Extend the handover that already carries browser sessions (hub/session-handover.ts) with the queue, including held loops and dropped entries. Entries can hold operator notes: owner-only file, deleted on read, accepted only for the same home, port and token, like the sessions.\n\nAdd the command the app uses: `ndx hub stop --for-update --holder=<name>` in packages/core/web.js. It refuses with a distinct exit code and changes nothing unless that holder's hold is in force and /api/hub/live-work says quiet, checked again immediately before stopping. It then asks for the handover and stops the hub as today, keeping the handover file. Plain `ndx hub stop` keeps its behavior and discards handovers. Installing can take longer than the present two minutes, so a handover written for an update is valid for 30 minutes; the ordinary one stays at two.\n\nAdd `ndx hub start`: starts the hub with no project argument when none runs, bringing back what hub.json lists, and does nothing when one is running. The new hub takes the queue once its projects are healthy, and records an entry whose project did not come back as dropped with the reason. Update the hub help text and docs/architecture/web-server.md.\n\nThe last check must be made inside the hub, not only by the command: the handover request for an update carries the holder, and the hub answers it only if that hold is in force and it is quiet at that moment, then admits nothing more (no new execute, command or MCP request is forwarded) until it exits. Otherwise work starting between the command's check and the stop would be cut off. If the command then fails to stop the hub, the hub returns to normal when the hold expires.\n\nHeld loops need three things the pause between tasks (892a7bd4) leaves open, because a held run is recorded only in its project server's memory (heldExecutions in packages/web/src/server/routes-hench.ts):\n1. After a restart the new project server has no record of the held run, so judgeResume answers 410 and the hub discards it without a word. An entry the new hub took from a handover must resume: let the hub say so in the replay, accepted only with the per-user token, and have the server run it unpinned with the checks every run faces. 410 and discard stay for a run the operator really stopped. While it waits after the restart it must still show as paused, and Stop must still remove it.\n2. A loop that has just exited is not running and not yet in the hub's queue until the next sweep. live-work must not be quiet while a project server has held runs the hub has not taken, and the hub sweeps them before it writes the handover.\n3. The epic-by-epic run in routes-rex/execution.ts keeps its place in memory only. Hand its state over as well, so that after the restart it continues if the hold paused it, and stays paused if the user had paused it."
acceptanceCriteria:
  - "After stop --for-update and hub start, projects, signed-in tabs and the queue in order are back"
  - "stop --for-update refuses, changing nothing, without the hold or when anything is running"
  - "A handover for another home, port or token, or an expired one, is ignored and deleted"
  - "Plain hub stop still discards the handover"
  - "Nothing can start between the hub's final quiet check and its exit"
  - "A loop paused by a hold resumes after a real hub and project server restart, with its remaining count and options, and is never silently discarded"
  - "live-work is not quiet while a paused loop has not reached the hub's queue"
  - "An epic-by-epic run paused by the hold continues after the restart, and one the user paused stays paused"
  - "An integration test restarts a real hub and project server with a held loop and a queued task, and both run afterwards in order"
priority: "high"
run: {"tier":"heavy","models":{"claude":"claude-opus-5-5"},"permissionMode":"acceptEdits","skipTestGate":true,"contextNotes":"Read packages/desktop/AGENTS.md and packages/web/src/hub/AGENTS.md first and keep them true: update any rule this task changes. Test only with a temporary NDX_HOME and spare ports, never the hub on 3117. Add a patch changeset for each published package you change (not @n-dx/desktop). Do not run ndx trust, ndx-use or ndx-update. Run only the scoped tests you touch."}
tags:
  - "hub"
  - "core"
  - "desktop"
blockedBy:
  - "892a7bd4-9bde-466a-921a-4b9e804f4044"
---

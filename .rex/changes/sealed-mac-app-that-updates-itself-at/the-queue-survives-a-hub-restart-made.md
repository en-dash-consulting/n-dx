---
id: "3656843a-1468-42e7-b289-6b3e3b5e4ee3"
type: "task"
title: "The queue survives a hub restart made for an update"
slug: "the-queue-survives-a-hub-restart-made"
shortTitle: "Queue survives a restart"
summary: "Waiting and paused work is handed to the new version, so nothing has to be started again by hand."
description: "The admission queue lives in memory, so restarting the hub loses it. Extend the handover that already carries browser sessions (hub/session-handover.ts) with the queue, including held loops and dropped entries. Entries can hold operator notes: owner-only file, deleted on read, accepted only for the same home, port and token, like the sessions.\n\nAdd the command the app uses: `ndx hub stop --for-update --holder=<name>` in packages/core/web.js. It refuses with a distinct exit code and changes nothing unless that holder's hold is in force and /api/hub/live-work says quiet, checked again immediately before stopping. It then asks for the handover and stops the hub as today, keeping the handover file. Plain `ndx hub stop` keeps its behavior and discards handovers. Installing can take longer than the present two minutes, so a handover written for an update is valid for 30 minutes; the ordinary one stays at two.\n\nAdd `ndx hub start`: starts the hub with no project argument when none runs, bringing back what hub.json lists, and does nothing when one is running. The new hub takes the queue once its projects are healthy, and records an entry whose project did not come back as dropped with the reason. Update the hub help text and docs/architecture/web-server.md.\n\nThe last check must be made inside the hub, not only by the command: the handover request for an update carries the holder, and the hub answers it only if that hold is in force and it is quiet at that moment, then admits nothing more (no new execute, command or MCP request is forwarded) until it exits. Otherwise work starting between the command's check and the stop would be cut off. If the command then fails to stop the hub, the hub returns to normal when the hold expires."
acceptanceCriteria:
  - "After stop --for-update and hub start, projects, signed-in tabs and the queue in order are back"
  - "stop --for-update refuses, changing nothing, without the hold or when anything is running"
  - "A handover for another home, port or token, or an expired one, is ignored and deleted"
  - "Plain hub stop still discards the handover"
  - "Nothing can start between the hub's final quiet check and its exit"
priority: "high"
run: {"tier":"heavy","models":{"claude":"claude-opus-5-5"},"permissionMode":"acceptEdits","skipTestGate":true,"contextNotes":"Read packages/desktop/AGENTS.md and packages/web/src/hub/AGENTS.md first and keep them true: update any rule this task changes. Test only with a temporary NDX_HOME and spare ports, never the hub on 3117. Add a patch changeset for each published package you change (not @n-dx/desktop). Do not run ndx trust, ndx-use or ndx-update. Run only the scoped tests you touch."}
tags:
  - "hub"
  - "core"
  - "desktop"
blockedBy:
  - "892a7bd4-9bde-466a-921a-4b9e804f4044"
---

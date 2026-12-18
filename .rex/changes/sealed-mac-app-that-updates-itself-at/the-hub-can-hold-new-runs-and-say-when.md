---
id: "9b11bf36-02fc-4fad-a4a3-6ae1418ba6d9"
type: "task"
title: "The hub can hold new runs and say when it is quiet"
slug: "the-hub-can-hold-new-runs-and-say-when"
shortTitle: "Hub holds new runs"
summary: "Gives the app a way to pause new work and know when nothing is running, so an update never cuts off an agent."
description: "In packages/web/src/hub.\n\nHold: POST /api/hub/hold { holder, reason, ttlMs } takes or renews a hold; DELETE /api/hub/hold { holder } releases it. Per-user token only: a browser session or a public request is refused, as for POST /api/hub/handover. One hold at a time, in memory; another holder gets 409 naming the first. ttlMs is bounded (default 60 s, at most 5 min) and an unrenewed hold expires by itself, so a crashed app can never leave the machine paused. While held, AdmissionGate admits nothing: requests queue with the usual 202 and a new reason \"held\", drain() releases nothing, and releasing the hold drains at once. Put the decision in decideAdmission so it stays pure. The queue snapshot, the admission header and the dashboard's queue strip say \"paused for an update\" rather than low memory or at capacity.\n\nThere is a race to close: a run the gate admitted a moment before the hold may not be counted yet. Being quiet must not be reported while an admitted execute request is still being proxied or a drain is in flight.\n\nQuiet: GET /api/hub/live-work (token only) answers { quiet, held, runs, commands, mcpSessions: { open, active }, sidecarTurns, unchecked } across all projects. Count what stopping the hub would end: dashboard executions (including epic-by-epic), dashboard commands such as plan, analyze or refresh, Sidecar turns, and MCP sessions with a request in flight or one in the last 2 minutes. An MCP client that is merely connected does not block (clients re-initialize when a session is gone); report it in \"open\". A run started in a terminal is not a child of the hub, so it is not counted. A server that cannot be read goes in unchecked and means not quiet. Extend the project server's /api/live-work for what it does not report yet, keeping existing fields."
acceptanceCriteria:
  - "While a hold is in force no queued or new dashboard run starts, and releasing or expiring it starts the queue again"
  - "quiet is true only when no dashboard run, command, Sidecar turn or active MCP request exists and every project could be read"
  - "A run admitted just before the hold is always counted before quiet is reported"
  - "Only the per-user token can hold, release or read live work"
  - "The dashboard says new work is paused for an update"
priority: "high"
run: {"tier":"heavy","models":{"claude":"claude-opus-5-5"},"permissionMode":"acceptEdits","skipTestGate":true,"contextNotes":"Read packages/desktop/AGENTS.md and packages/web/src/hub/AGENTS.md first and keep them true: update any rule this task changes. Test only with a temporary NDX_HOME and spare ports, never the hub on 3117. Add a patch changeset for each published package you change (not @n-dx/desktop). Do not run ndx trust, ndx-use or ndx-update. Run only the scoped tests you touch."}
tags:
  - "hub"
  - "desktop"
---

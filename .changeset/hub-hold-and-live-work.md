---
"@n-dx/web": patch
---

The hub can pause new dashboard runs for an update, and the dashboard says "new work is paused for an update" while it does.

`POST /api/hub/hold { holder, reason, ttlMs }` takes or renews the hold and `DELETE /api/hub/hold { holder }` releases it. Runs already going finish; new and queued runs wait with reason `held` and start as soon as the hold is released or expires. One holder at a time; another gets 409 naming the first. `ttlMs` defaults to 60 s and is capped at 5 minutes, so a holder that crashes cannot leave the machine paused.

`GET /api/hub/live-work` answers `{ quiet, held, runs, commands, mcpSessions: { open, active }, sidecarTurns, unchecked }` across every project: dashboard runs (epic-by-epic too), dashboard commands, Sidecar turns and MCP sessions with a request in the last 2 minutes. A merely connected MCP client does not block, a run started in a terminal is not counted, and a project server that cannot be read keeps it from being quiet. A run admitted just before the hold is counted until its server has it. The project server's `GET /api/live-work` adds `runs`, `commands` and `mcp` beside its existing fields.

All three hub routes take the per-user token only; a browser session or a public request is refused.

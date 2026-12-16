---
id: "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
type: "capability"
title: "Desktop workspace around the hub dashboard"
slug: "desktop-workspace-around-the-hub"
statement: "A local desktop application hosts the hub-served dashboard unchanged and adds a machine-wide workspace around it: every registered repository and worktree, and a read-only monitor of running, failed, stalled and queued agent runs, without becoming a second scheduler or PRD store."
criteria: [{"id":"desktop-reuses-dashboard","text":"The desktop window shows the actual hub-served dashboard, signed in through the hub's existing credential flow, with no forked page registry or static export."},{"id":"desktop-switches-context","text":"Repositories and their worktrees are listed and switched through the dashboard's /p/<id>/w/<key>/ addresses."},{"id":"desktop-global-monitor","text":"Machine-wide running, attention (failed vs missed heartbeat) and queued views are built from the hub's project inventory, queue and each project's /api/live, marking unreachable projects unavailable."},{"id":"desktop-leaves-servers","text":"Quitting or restarting the desktop app leaves the hub, project servers, MCP sessions and agent runs running."}]
---

## History

- 2026-12-15 8fbc23b1-709a-483c-89c7-e7beca1211a4 added: n-dx Desktop macOS beta: Electron workspace around the hub-served dashboard

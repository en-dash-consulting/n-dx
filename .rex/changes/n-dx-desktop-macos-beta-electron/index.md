---
id: "8fbc23b1-709a-483c-89c7-e7beca1211a4"
type: "change"
title: "n-dx Desktop macOS beta: Electron workspace around the hub-served dashboard"
slug: "n-dx-desktop-macos-beta-electron"
summary: "A locally runnable Mac desktop app that wraps the existing n-dx dashboard with a sidebar of every registered repository and worktree, plus machine-wide views of running, failed, stalled and queued agent runs. It reuses the dashboard and hub rather than replacing them, so the CLI and browser keep working unchanged."
intent: "Beta of n-dx Desktop for macOS. A thin Electron shell (private workspace package `packages/desktop`, `@n-dx/desktop`, never a dependency of core or the CLI install path) connects to the existing per-user hub (port 3117 by default, `$NDX_HOME/auth.token`), and hosts the real hub-served Preact dashboard in a WebContentsView, signed in through the existing nonce exchange (`POST /api/auth/nonce` with the token, then `?ndx_nonce=`). Around it: a collapsible left sidebar (Workspace: Overview, All runs, Attention, Queue; Repositories: registered projects with their linked worktrees and status) and a read-only global monitor built from `GET /api/hub/projects`, `GET /api/hub/queue` and one `GET /p/<id>/api/live` per reachable project. Clicking a run lands in that project's dashboard at `/p/<id>/[w/<key>/]live/task/<taskId>?run=<runId>`. Execution, mutation and approval controls stay in the project dashboard. Design reference (screenshots, mockup with synthetic data — do not ship its code or values): /Users/ryankeith/.codex/visualizations/2026/12/14/01a27694-8c4b-7fd2-9ce3-d5435adeb472/ (desktop-work.png, desktop-all-runs.png, desktop-dark.png, ndx-desktop.html). Full brief: ndx-desktop-beta.md in that folder. Deferred: signing, auto-update, packaging, bundled Node, native notifications, global approvals, non-macOS."
acceptanceCriteria:
  - "`pnpm --filter @n-dx/desktop dev` (or a documented root script) launches a working Electron window on macOS against a running hub and real local project data"
  - "The hub-served dashboard renders unmodified inside the window, signed in, with its own navigation, theme switching, search, settings, commands and bottom bar"
  - "Collapsible sidebar lists registered repositories and their worktrees; switching uses /p/<id>/w/<key>/ addresses and lands on Work → Now"
  - "Global Overview, All runs, Attention and Queue views read the hub's real APIs; unreachable projects are marked unavailable without breaking the rest"
  - "Clicking a run opens that project/worktree's Live task page with the exact run selected; Back restores the global view"
  - "Quitting the app leaves the hub, project servers and agent runs running"
  - "Browser dashboard and CLI behave as before; scoped tests and required root tests pass"
amends: [{"target":"d364ce64-0c5a-4c60-b99c-91094a43d2c1","delta":"added","summary":"n-dx Desktop macOS beta: Electron workspace around the hub-served dashboard","criteria":{"add":[{"id":"desktop-reuses-dashboard","text":"The desktop window shows the actual hub-served dashboard, signed in through the hub's existing credential flow, with no forked page registry or static export."},{"id":"desktop-switches-context","text":"Repositories and their worktrees are listed and switched through the dashboard's /p/<id>/w/<key>/ addresses."},{"id":"desktop-global-monitor","text":"Machine-wide running, attention (failed vs missed heartbeat) and queued views are built from the hub's project inventory, queue and each project's /api/live, marking unreachable projects unavailable."},{"id":"desktop-leaves-servers","text":"Quitting or restarting the desktop app leaves the hub, project servers, MCP sessions and agent runs running."}]},"proposed":"A local desktop application hosts the hub-served dashboard unchanged and adds a machine-wide workspace around it: every registered repository and worktree, and a read-only monitor of running, failed, stalled and queued agent runs, without becoming a second scheduler or PRD store.","under":"4d62fa6c-ad0d-4e1e-91f8-c2f1ebe696e7","title":"Desktop workspace around the hub dashboard","type":"capability"}]
priority: "high"
tags:
  - "desktop"
  - "web"
  - "hub"
---

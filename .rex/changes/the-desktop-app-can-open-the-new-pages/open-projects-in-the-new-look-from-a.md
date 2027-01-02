---
id: "1d3c839f-6791-4e94-a9ee-45ce8e15277b"
type: "task"
title: "Open projects in the new look from a View menu setting"
slug: "open-projects-in-the-new-look-from-a"
summary: "One setting in the desktop app switches between the dashboard and the new pages."
description: "In `packages/desktop`: a View menu item, New look (preview), remembered in the app's preferences, off by default. On: the shell's own sidebar gives way and the project's `/p/<id>/app/` (or `/p/<id>/w/<key>/app/`) fills the window, with room for the window buttons and a draggable top bar: pass the frame facts (platform, inset) to the page the way the shell gets `?chrome=`, and add the drag regions to `packages/app`'s top bar. Off: exactly today's window. Switching keeps the project. A server that has no `/app/` (older n-dx) keeps the dashboard and says once that this project's n-dx is older.\n\nKeep the shell's setup states as they are: with no hub, no n-dx or no project, today's screens show, in both looks. The navigation guard, the session nonce and external links behave as they do for the dashboard, and the monitor is reachable from the menu. Open the dashboard is in the project menu of the new pages and in the View menu."
acceptanceCriteria:
  - "The setting is off by default and survives a restart"
  - "With it off, the window, menus and requests are as before, by the existing tests"
  - "With it on, the project's new pages fill the window, its buttons are not covered and the top bar drags"
  - "A server without /app/ falls back to the dashboard with one plain message"
  - "The navigation guard refuses the same addresses in both looks"
  - "Tests cover the preference, the address, the fallback and the frame facts"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "1e6ccdd8-a748-496c-bf0b-af09caff5c16"
---

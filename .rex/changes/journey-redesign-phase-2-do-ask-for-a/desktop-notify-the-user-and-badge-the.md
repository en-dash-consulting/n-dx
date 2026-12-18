---
id: "3bea2219-27af-4a5f-b969-4f7b84a6a2fc"
type: "task"
title: "Desktop: notify the user and badge the dock when a build is ready or needs them"
slug: "desktop-notify-the-user-and-badge-the"
shortTitle: "Desktop notifications and dock badge for ready or needs-you builds"
summary: "Calls the user back when a build finishes or gets stuck, even if the n-dx window is closed."
description: "Desktop is the front door, so a finished build must reach a user who has looked away. Today the only notification is an opt-in browser one on the Runs page (`packages/web/src/viewer/components/active-tasks-panel.ts`), and Desktop has no native notification or dock badge.\n\nIn `packages/desktop`, raise a native notification when, for any registered project, a build becomes ready to review, a build fails or stalls, or an AI becomes blocked. Derive these from the monitor model's existing attention data (`src/shared/monitor-model.ts`, `attentionRows`) by comparing successive snapshots, so each event notifies once. Clicking a notification focuses the window on that project's Result or Building page. Show the count of items waiting as the dock badge on macOS; clear it when none remain.\n\nRespect the operating system's permission: ask once, at the moment the first build is started, with one sentence on why. Add a Desktop preference to turn notifications off. No notification for a build the user is currently looking at in a focused window. Windows is out of scope for the Desktop preview; guard platform-specific calls."
acceptanceCriteria:
  - "A build becoming ready, failing, or stalling raises exactly one notification each"
  - "Clicking a notification opens the window on that project's result or build page"
  - "The dock badge equals the number of items waiting and clears at zero"
  - "Permission is requested once, when the first build starts, and a preference turns notifications off"
  - "No notification is raised for the build shown in the focused window"
  - "The snapshot-comparison logic is a pure function with unit tests"
priority: "high"
tags:
  - "journey-redesign"
  - "desktop"
---

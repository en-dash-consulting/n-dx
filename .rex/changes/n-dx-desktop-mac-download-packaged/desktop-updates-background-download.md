---
id: "39fb8b0e-2b88-4d86-8f0c-953c8f562bf2"
type: "task"
title: "Desktop updates: background download, restart only when the user agrees"
slug: "desktop-updates-background-download"
shortTitle: "Desktop app updates itself"
summary: "The app tells people when a new version is ready and installs it when they choose, without interrupting running agents."
description: "Use `electron-updater` with the generic provider. The feed is a static file on docs.n-dx.dev that points at the GitHub release assets. Confirm first that the generic provider accepts asset URLs on another host; if not, choose between a custom provider and hosting the archive beside the feed, and record why.\n\n- Check at launch and once a day. Download in the background. Show \"Restart to update\"; never restart or quit by itself. Restarting leaves the hub, project servers and agent runs going, as quitting does today.\n- Only in the packaged app; a source checkout never checks.\n- Publishing the feed is the last release step and can be done separately, so a build can be tried before anyone is offered it.\n- Withdrawing a bad version: point the feed back so no one else is offered it, then ship a higher version for those who have it. Write this down as a short runbook.\n- A setting turns update checks off. The check sends nothing about the user or their projects.\n- A failed or offline check is quiet and retried later.\n\nSuggested model: Opus 5.5."
acceptanceCriteria:
  - "A packaged app that sees a newer version in the feed downloads it, says it is ready and installs it only when the user agrees; tested against a local feed up to the point where macOS requires a signature"
  - "Restarting to update leaves the hub, project servers and agent runs going"
  - "A source checkout never checks, checks can be turned off, and a failed or offline check stays quiet"
  - "The app never restarts without the user's action"
  - "RELEASING.md says how to offer an update and how to withdraw one"
priority: "high"
tags:
  - "desktop"
  - "release"
  - "security"
blockedBy:
  - "99db54ed-0531-4e39-889a-aa76fe979101"
---

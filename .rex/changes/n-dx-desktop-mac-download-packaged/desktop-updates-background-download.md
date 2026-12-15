---
id: "39fb8b0e-2b88-4d86-8f0c-953c8f562bf2"
type: "task"
title: "Desktop updates: say when a new version is ready, install only when the user agrees"
slug: "desktop-updates-background-download"
shortTitle: "Desktop app updates itself"
summary: "The app tells people when a new version is ready and installs it when they choose, without interrupting running agents."
description: "Use Electron's built-in `autoUpdater` (Squirrel.Mac) with `serverType: \"json\"` and a static feed on docs.n-dx.dev. No new dependency: `electron-updater` uses the same Squirrel underneath on a Mac, and would add about ten packages to ship inside the app. Squirrel checks that an update is signed by the same team as the running app.\n\n- Feeds: `docs/public/desktop/darwin-arm64.json` and `darwin-x64.json`, in Squirrel.Mac's static format (`currentRelease`, `releases[].version`, `releases[].updateTo` with `version`, `url`, `name`, `notes`, `pub_date`). `url` points to the GitHub release's .zip. Commit no live feed while no signed release exists: the app must treat a 404 as \"no update\" quietly. Provide `scripts/update-feed.mjs` that writes both files from a version and the artifact names, with tests.\n- **Ask before downloading.** Squirrel applies a downloaded update the next time the app starts, whatever the user chose. So the app reads the feed itself, compares versions, and shows \"Version X is available\" with Update and Not now. Only Update calls `autoUpdater.checkForUpdates()`; once downloaded it shows \"Restart to update\". Never restart or quit by itself.\n- Check shortly after launch and once a day, only in a packaged app. A source checkout never checks. A setting in the app turns checks off; \"Check for Updates…\" in the app menu works either way.\n- The request carries nothing about the user or their projects. Accept only https URLs, for the feed and for the download, from an allow-list: docs.n-dx.dev and this repository's GitHub releases. Treat the feed as untrusted data: validate it, and show its text as plain text.\n- Failed, offline or malformed checks are quiet when automatic, and say so plainly when the user asked. An unsigned build cannot install updates: say so instead of failing.\n- Restarting to update leaves the hub, project servers and agent runs going, as quitting does today.\n- For testing only, an environment variable may point a non-release build at a local feed; a release-signed build ignores it.\n- `RELEASING.md`: how to offer an update (the last release step), and how to withdraw one: point the feed back so no one else is offered it, then ship a higher version for those who have it.\n\nSuggested model: Opus 5.5. Runs use --skip-test-gate. You cannot open a window; the operator checks the look."
acceptanceCriteria:
  - "A packaged app that sees a newer version in the feed says so and downloads nothing until the user agrees; checked against a local feed up to the point where macOS requires a signature"
  - "The app never restarts without the user's action, and restarting leaves the hub, project servers and agent runs going"
  - "A source checkout never checks, checks can be turned off, and failed or offline automatic checks stay quiet"
  - "A feed or download address outside the allow-list is refused, and the feed is validated as untrusted data"
  - "RELEASING.md says how to offer an update and how to withdraw one"
priority: "high"
tags:
  - "desktop"
  - "release"
  - "security"
blockedBy:
  - "99db54ed-0531-4e39-889a-aa76fe979101"
---

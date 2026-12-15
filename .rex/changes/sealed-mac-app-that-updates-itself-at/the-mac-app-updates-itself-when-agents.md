---
id: "ed3528a5-0784-42d3-b993-0f55f6e3b07f"
type: "task"
title: "The Mac app updates itself when agents are quiet"
slug: "the-mac-app-updates-itself-when-agents"
shortTitle: "Update at a quiet moment"
summary: "The app waits for running tasks to finish, pauses the next one, updates, and lets work carry on. People can choose automatic updates or be asked each time."
description: "packages/desktop: src/main/updater.ts, src/shared/update-model.ts and a new pure state machine for the quiet-moment flow, with no Electron import so tests drive it.\n\nSetting: \"Install updates\" = Automatically when agents are quiet (default) | Ask me first. Kept beside the existing automatic-check setting and reachable from the app menu.\n\nFlow on the Mac: idle -> available -> holding (waiting for quiet) -> asking (ask mode only) -> downloading -> stopping hub -> installing. Squirrel is called only once quiet and held, because it installs whatever it has downloaded at the next quit. The hold is renewed while the app waits, asks or downloads, and is always released on failure, decline, timeout or quit. quitAndInstall happens only after `ndx hub stop --for-update` succeeds; if that refuses, go back to waiting.\n\nWaiting: do not hold the queue while long tasks finish for nothing. Wait without a hold until no run is in progress or a loop is between tasks would starve on a busy machine, so take the hold as soon as an update is available and let running tasks finish, but give up the hold if quiet has not come after 60 minutes and try again 6 hours later; after three such tries ask the user. In ask mode the prompt appears once quiet: Update now / Later; Later releases the hold and does not ask again for that version until the next day. An unanswered prompt releases the hold after 5 minutes and becomes a menu item, so an away user's queue keeps moving. The window says what is happening (\"Update ready. Waiting for 2 tasks to finish. New tasks are paused.\") with Update now and Not now; Update now never stops a running task, it only skips the question.\n\nWhich hub: only a hub running from this app's bundle has to stop. A hub started by the user's own ndx is left alone with no hold, and the app just updates itself. Decide from the hub's health/build identity and executable path, not from a guess; add the field to the hub's health answer if it is missing (token only).\n\nAfter relaunch the new app runs `ndx hub start`, which resumes the queue. If the app was replaced but the old hub is somehow still running from the bundle, use the same hold and quiet steps to restart it. If the app cannot start the hub, show the existing setup state with the reason.\n\nUpdate the rule list in AGENTS.md (the Hub contract forbids stop and handover routes: this flow is now the one exception), README.md and RELEASING.md. Windows keeps opening the download in the browser."
acceptanceCriteria:
  - "In automatic mode an update installs without a question once no run is in progress, and the queue and loops resume on the new version"
  - "In ask mode nothing is downloaded or installed until the user agrees, and an unanswered question does not keep work paused for more than 5 minutes"
  - "No path downloads through Squirrel or stops the hub while a run is in progress"
  - "A failed check, download or stop, a declined prompt, or the app quitting releases the hold"
  - "A hub started by the user's own ndx is never held or stopped"
priority: "high"
run: {"tier":"heavy","models":{"claude":"claude-opus-5-5"},"permissionMode":"acceptEdits","skipTestGate":true,"contextNotes":"Read packages/desktop/AGENTS.md and packages/web/src/hub/AGENTS.md first and keep them true: update any rule this task changes. Test only with a temporary NDX_HOME and spare ports, never the hub on 3117. Add a patch changeset for each published package you change (not @n-dx/desktop). Do not run ndx trust, ndx-use or ndx-update. Run only the scoped tests you touch."}
tags:
  - "desktop"
  - "release"
blockedBy:
  - "3656843a-1468-42e7-b289-6b3e3b5e4ee3"
  - "52609e46-8522-46b0-9782-9acd0175ade8"
---

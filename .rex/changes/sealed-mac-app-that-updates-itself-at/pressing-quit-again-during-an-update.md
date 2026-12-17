---
id: "d8b6f4e4-a47b-4a85-a3f6-aa91e29db6de"
type: "task"
title: "Pressing Quit again during an update waits for the hub to stop"
slug: "pressing-quit-again-during-an-update"
shortTitle: "Waiting on hub shutdown after second Quit"
description: "Found in review of ed3528a5. In packages/desktop/src/main/desktop.ts the before-quit handler sets #quitReady = true before Updater.beforeQuit() has run. That step can take minutes (it runs ndx hub stop --for-update). A second Quit, Cmd-Q or a logout during it finds #quitReady set and lets the quit through, so Squirrel can replace the app bundle under a hub still running from it.\n\nSet #quitReady only when beforeQuit has settled, remember that one is under way, and prevent every further quit until then without starting a second beforeQuit. Put the decision somewhere a unit test can drive without Electron, beside the existing updater code. quitAndInstall must still go through. No changeset for @n-dx/desktop."
acceptanceCriteria:
  - "A second quit while the hub is being stopped is held, and beforeQuit runs once"
  - "The app quits as soon as that step has finished or failed"
  - "quitAndInstall is not held"
priority: "high"
run: {"tier":"standard","models":{"claude":"claude-sonnet-5-5"},"permissionMode":"acceptEdits","skipTestGate":true,"contextNotes":"Read packages/desktop/AGENTS.md first and keep it true. Do not run ndx trust, ndx-use or ndx-update, and never touch the hub on 3117. Run only the desktop unit tests and typecheck."}
---

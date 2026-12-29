---
id: "0dd5318d-25f6-4686-a0d0-e59a69ca5d2b"
type: "task"
title: "Unsigned Mac builds send updates to the download page"
slug: "unsigned-mac-builds-send-updates-to"
summary: "An unsigned preview app cannot install a signed update by itself, so it shows the new version and opens the download page instead of pausing work for an install that would fail."
description: "Squirrel.Mac only installs an update signed like the running app, so an ad-hoc (preview) build would hold runs, pause loops and download for an update it can never install, then retry forever. In packages/desktop/src/shared/update-model.ts, a darwin build without ndxDesktop.releaseSigned uses install 'browser' (open https://docs.n-dx.dev/desktop/ in the system browser, never Squirrel, never a hold); keep 'squirrel' for release-signed builds and for an unsigned build reading the NDX_DESKTOP_UPDATE_FEED test feed, so local quiet-update trials still work. Keep the stale-hub restart (checkRunningHub, the hub left running from a replaced bundle after a manual reinstall) working in browser mode on the Mac: it must restart the app's own hub at a quiet moment. Update the README Updates section and packages/desktop/AGENTS.md Updates bullets."
acceptanceCriteria:
  - "An unsigned packaged Mac build offering a newer feed version opens the desktop download page and takes no hold, pauses no loop and calls no Squirrel method (test)"
  - "A release-signed Mac build, and an unsigned build with NDX_DESKTOP_UPDATE_FEED set, still use the quiet-moment Squirrel path (tests)"
  - "After a manual reinstall, an unsigned app still restarts its own hub left running from the replaced bundle at a quiet moment (test)"
  - "pnpm --filter @n-dx/desktop typecheck and test pass"
priority: "high"
---

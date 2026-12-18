---
id: "4d31c585-9028-4612-b7ed-083670381e00"
type: "task"
title: "The Mac updater recovers from a stalled download, rechecks before quitting, and keeps the restart flag until the hub is back"
slug: "the-mac-updater-recovers-from-a"
shortTitle: "Mac updater: stall recovery, quit recheck, restart flag"
summary: "Closes three rare gaps in how the Mac app updates itself: it no longer sits on Downloading forever, never installs under a running hub because a download finished during quit, and does not forget to bring the hub back when its first restart attempt fails."
description: "Third-pass review of #1206, findings 6, 9 and 10. All in packages/desktop; no other package.\n\n6 (Medium). packages/desktop/src/shared/quiet-update.ts `downloading`: after the download deadline the phase becomes `{held:false, late:true}`, and the tick acts only while `held`, so it stays there; a download started unheld has no deadline at all. `Updater.check()` (src/main/updater.ts) returns early whenever there is a status, and `checkRunningHub` refuses unless idle, so no newer version is offered and a stale hub is never restarted until relaunch. Fix: a second deadline after the release (and a deadline for an unheld download) moves the phase to `idle` with an `inform` saying the download did not finish and the app will try again later. `#onDownloaded` already handles a late completion; keep that working from idle.\n\n9 (Low–medium). `Updater.beforeQuit` decides `needsStop` from a snapshot before its awaits. If `update-downloaded` fires during `hub.role()`, `hub.hold()` or `hub.release()`, nothing re-checks `quitNeedsHubStop`, and Squirrel installs at quit with the app's hub still running from the old bundle. Fix: after the awaits, re-check `quitNeedsHubStop` and, if it is now needed and no stop ran, run the shared stop (`#stopOnce`) before returning, with the same success and failure handling as the first path.\n\n10 (Low). src/main/desktop.ts clears the restart-after-update flag (`#setResumeHub(null)`) before checking the location and starting the hub, so a failed or timed-out `ndx hub start` on relaunch loses the flag and the stopped port, and the queued hand-over expires. Fix: clear it only once the hub has started (the start's success path, e.g. `onStarted`).\n\nEach fix gets a test that fails first (state machine for 6, a fake squirrel firing downloaded during release() for 9, a failing start keeping the flag for 10). Run the desktop typecheck and suite. No changeset (desktop has its own version line and none for this PR's fixes). Never use port 3117 or the user's NDX_HOME."
acceptanceCriteria:
  - "A download that misses its deadline, held or not, ends in idle with an inform, and a later completion still installs"
  - "beforeQuit re-checks after its awaits and stops the hub when a download arrived meanwhile"
  - "The restart-after-update flag and port are cleared only after the hub has started"
  - "Each fix has a test that fails before it; desktop typecheck and suite pass"
priority: "medium"
tags:
  - "desktop"
---

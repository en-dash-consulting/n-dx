---
id: "a767db62-5838-461a-86e7-808de2cd31a2"
type: "task"
title: "The Mac updater rechecks before it downloads, bounds a stalled download, shares one hub stop, keeps its deadline, and restarts the right hub on the right port"
slug: "the-mac-updater-rechecks-before-it"
shortTitle: "Mac updater review fixes"
summary: "Fixes six review findings in the Mac app's quiet-moment update so it never installs while work has started again, never holds work forever on a stalled download, never touches a hub the user started themselves, and always brings the stopped hub back where it was."
description: "Review of #1206 (packages/desktop): first review (2026-12-16 03:53 UTC) items 1-5, and the second review (2026-12-16 04:38 UTC, comment 4940860148) item 6, folded in by the top-level hub's overnight call; see overnight-judgement-calls.md.\n\n1. Shared stop (comment 4940547951, src/main/updater.ts `beforeQuit`): `#stopHub()` may already be waiting on the CLI when Cmd-Q calls `beforeQuit`, which resets to idle and discards the pending result (resumeHub stays false) or launches a second stop. Share one in-flight stop promise between both paths and persist the restart flag on success before quit is allowed.\n\n2. Recheck after consent (comment 4940547972, src/shared/quiet-update.ts `asking`): the prompt can outlive the 3-minute hold, and `asking` ignores failed renewals; acceptance after expiry goes straight to `download`. Keep the consent, then reclassify the hub and confirm a current owned hold plus a fresh quiet result before downloading. Cover a hub that starts while the prompt is open.\n\n3. Deadline across exit 75 (comment 4940547979): each `not-quiet` creates a new hold with `since = now` and zero tries, so a hub that keeps refusing never releases. Keep the original wait deadline and attempt count across these retries and apply the normal release/backoff policy when it passes.\n\n4. Ownership on hold and renew (comment 4940547986, src/main/update-hub.ts): `hold()` uses `locate()` alone, so a terminal-started hub that replaced the bundled one gets `POST /api/hub/hold`. Bind hold and renewals to the verified hub identity (pid/port from the classification) and reclassify on a change before sending a hold.\n\n5. Port on restart (comment 4940547991): recovery runs `hub start` without the stopped hub's port and the relaunch path persists only a boolean, so a hub stopped on 4555 restarts on the default port and `takeHubHandover` drops the 4555 hand-over. Store the verified port with the resume flag (prefs) and use it for both recovery and relaunch; keep reading the old boolean pref.\n\n6. Stalled download (second review, comment 4940860148, src/shared/quiet-update.ts `downloading`): the phase only renews the hold; with no Squirrel completion event it renewed 1,440 times over 24 hours, never released, and kept canPutOff false, blocking every queued task. The feed timeout covers only the initial lookup. Give the download a deadline that releases the hold and lets work resume; if completion arrives late, take the hold again and check quiet before stopping the hub."
acceptanceCriteria:
  - "A Quit while the automatic stop is in flight waits for that same stop (no second stop) and, when it succeeds, the restart flag is saved before the app quits (test)"
  - "Consent given after the hold lapsed or while a hub started leads to reclassify, a fresh owned hold and a fresh quiet reading before any download (tests for a failed renewal then acceptance, and a hub starting while the prompt is open)"
  - "Repeated exit-75 refusals keep the original deadline and try count, and release with the normal backoff once the deadline passes (test)"
  - "A hold or renewal is never sent to a hub other than the one classified as the app's own; a replaced hub is reclassified first (two-hub test)"
  - "The stopped hub's port is saved with the resume flag and used by both recovery and relaunch; an old boolean-only pref still loads (tests)"
  - "Second review, finding 1: a download with no completion event releases the hold by its deadline and work resumes; a late completion takes the hold again and rechecks quiet before stopping the hub; a test fails without the fix and passes with it"
  - "The completion summary names both reviews and each finding it addresses"
  - "pnpm --filter @n-dx/desktop typecheck and test pass"
priority: "high"
run: {"tier":"heavy","models":{"claude":"claude-opus-5-5"},"permissionMode":"acceptEdits","skipTestGate":true}
tags:
  - "desktop"
  - "review-1206"
---

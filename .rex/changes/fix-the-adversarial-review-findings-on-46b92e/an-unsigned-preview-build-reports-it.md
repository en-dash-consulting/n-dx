---
id: "4173db16-27ff-4fe1-99a0-f5084311c94c"
type: "task"
title: "An unsigned preview build reports it is up to date when a newer preview has been published"
slug: "an-unsigned-preview-build-reports-it"
shortTitle: "Preview says up to date when it is not"
description: "Verdict: should-fix. Severity medium (a wrong answer users act on, on the main path for preview users).\n\nTrigger: a user runs preview 1.0.2; preview 1.0.3 is published and no signed release or feed exists. Check for Updates gets a 404 from the feed and says \"n-dx Desktop is up to date. You have version 1.0.2.\" Once a feed exists it lists only signed versions, so a preview never learns of a newer preview. Running update-feed.mjs for a preview would point the signed feed at a zip name the preview release does not have.\n\nEvidence: packages/desktop/src/main/updater.ts, the 404 branch beside the new browser path.\n\nFix (recommended, both): on the browser install path for macOS, a manual check that gets a 404 says that no update information is published yet and that newer previews are listed on the download page; RELEASING's Unsigned preview section says not to run update-feed.mjs for a preview."
acceptanceCriteria:
  - "On an unsigned macOS build, a manual check that finds no feed does not say the app is up to date, and points at the download page"
  - "An updater unit test covers the 404 on the browser install path"
  - "RELEASING.md says update-feed.mjs is not run for a preview"
priority: "medium"
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
source: "ndx-adversarial-review"
---

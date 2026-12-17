---
id: "a1f1c29f-9920-466c-b169-cfadf005a5bc"
type: "task"
title: "Epic-by-epic runs paused for an update resume when the update is cancelled"
slug: "epic-by-epic-runs-paused-for-an-update"
shortTitle: "Resume update-paused epics on cancel"
summary: "Fixes a review finding where an epic-by-epic run paused for an update stayed paused forever if the user chose Later or the download failed."
description: "Review of #1206 (comment 4940547997, packages/web/src/server/routes-rex/execution.ts). An epic-by-epic run paused here with `UPDATE_PAUSED_MESSAGE` only continues through `handleRestorePausedRun` on a replacement server. If the hold is released or expires without a restart (Later, or a failed download), `onHoldChange(null)` sweeps hench runs only and the epic slot stays paused. On release or expiry, resume slots paused for the update (identified by that message or an explicit flag), keeping manual pauses paused and keeping the existing trust checks."
acceptanceCriteria:
  - "When the update hold is released or expires without a restart, an epic-by-epic slot paused for the update resumes and picks the same epic up again (tests for a decline and for a failed download)"
  - "A slot the user paused by hand stays paused"
  - "Resume goes through the same trust checks as a manual resume"
  - "Scoped web tests pass"
priority: "medium"
run: {"tier":"standard","models":{"claude":"claude-sonnet-5-5"},"permissionMode":"acceptEdits","skipTestGate":true}
tags:
  - "desktop"
  - "hub"
  - "review-1206"
---

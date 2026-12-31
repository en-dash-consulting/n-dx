---
id: "3f7e2de9-f1fb-43a7-9c69-80542d6c666f"
type: "task"
title: "Show quick review on a live run"
slug: "show-quick-review-on-a-live-run"
summary: "While a task runs, its page shows what quick review is doing, and afterwards what became of everything the reviewers found."
description: "- **Server** (packages/web/src/server/routes-live-task.ts): pass the saved run record's `quickReview` on as `quickReview` on the run, whole and with its recorded field names (types: RunQuickReviewRecord in packages/hench/src/schema/v1.ts), null when the run has none. The new desktop UI reads the same block, so do not rename, reduce or relabel it on the server. The only change: `reportPath` and `fix.undonePatch` become repo-relative, or are left out when they lie outside the repository. A record written by another version must not break the route or the page.\n- **Review tab** (packages/web/src/viewer/views/live-review.ts, live-review-model.ts): a Quick review section above the review pass's own. While it runs: the current stage of four (reviewing, fixing, testing, checking). At the end: what became of the fix in one line (kept; kept but not checked, with the reason; undone, with the reason; nothing to fix; no fix session, with the reason), each finding with its title, place, severity, outcome and reason, what the step cost and how long it took. The tab appears when a run has either a review pass or a quick review.\n- **Summary tab and stage strip**: count a run with only a quick review as reviewed, so its Review stage and the \"What the review found\" block are right. With only a quick review, do not claim an adversarial review is pending or never started.\n- Say how many reviewers reported (usable of reviews). Do not present agreement between reviewers as certainty.\n- **Words, shared with the new desktop UI:** the step is \"Quick review\". Stages: \"Reviewing. Three fresh reviewers read the change.\" (with the real number), \"Fixing what they found\", \"Testing the fix\", \"Checking the fix\". Outcomes: fixed is \"fixed\", deferred is \"left for later\", dropped is \"not worth fixing\". An undone fix: \"The fix was undone. The change itself is as it was.\" A check that did not run: \"Kept, but nobody checked the fix.\"\n\nOut of scope: a second place to change the settings, packages/desktop, packages/graview and packages/graview-face."
acceptanceCriteria:
  - "While the step runs, the page shows its current stage and updates without a reload"
  - "At the end each finding shows its outcome and reason, and an undone or unchecked fix says so in plain words"
  - "A run without the step shows no quick review section, and a run with only the step shows nothing about an adversarial review"
  - "A record with missing or unknown fields still renders"
  - "The section works with a keyboard, on a phone width and in dark mode"
  - "A patch changeset is added for @n-dx/web"
priority: "medium"
tags:
  - "quick-review"
  - "pr-4"
blockedBy:
  - "dd6614ed-782c-43d8-b86e-c755681035e1"
---

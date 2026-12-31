---
id: "dd6614ed-782c-43d8-b86e-c755681035e1"
type: "task"
title: "Set quick review from the dashboard"
slug: "show-quick-review-in-the-dashboard"
summary: "Someone can turn quick review on, choose how many reviewers it uses, and switch it for one run, without a terminal."
description: "- **Robot Wrangler, Review section** (packages/web/src/viewer/views/robot-wrangler.ts): one switch and, while it is on, the number of reviewers (1 to 5) as the same kind of choice as Fix rounds. It sits below the Off, Self and Pair cards as its own group, because it works with each of them, Off included. It saves `hench.quickReview.enabled` and `hench.quickReview.reviews`. Say in one or two sentences what it does: after a task validates, fresh reviewers read the diff, one fresh session fixes what they found, and one last reviewer checks the fix. Mark it experimental.\n- **Server** (packages/web/src/server/llm-review.ts and what feeds it): a `quickReview` block beside `review` in GET /api/llm/config with value and source for both settings, whether the step can run (it needs the CLI provider) and a sentence when it cannot. The write check refuses what `ndx config` refuses, in the same words.\n- **Prepare task** (packages/web/src/shared/run-options.ts, prepare-task-model.ts, prepare-task-modal.ts): one On/Off field for this run, with its source and its saved value like the other fields, sent as `--quick-review` or `--no-quick-review`. Saving the task's settings saves `run.quickReview`. On the API provider the field is off, disabled, and says why, so the page never builds a command hench refuses. `quickReview` then joins both option tables, so drop the exceptions the previous task left for it (SAVED_ONLY in tests/e2e/run-options-contract.test.js, the carry-over in saveBodyOf).\n- The Hench settings page already has both fields (hench-config-fields.ts); leave them.\n\nWeb does not depend on hench, so the limits and the default are copied and a test keeps the copies equal, as for the review rounds. Update docs/cli-ui-gap.md only if a row there is now wrong.\n\nOut of scope: the live run page (its own task), the default (stays off), packages/desktop, packages/graview and packages/graview-face."
acceptanceCriteria:
  - "A user can turn the step on and set 1 to 5 reviewers from Robot Wrangler, with review Off, Self or Pair, and an invalid value is refused with the message ndx config gives"
  - "Prepare task shows the setting and where it came from, and the command it prints runs the same thing"
  - "On a provider that cannot run the step, both screens say so and neither offers to turn it on"
  - "The controls work with a keyboard, on a phone width and in dark mode"
  - "A patch changeset is added for @n-dx/web"
priority: "medium"
tags:
  - "quick-review"
  - "pr-4"
source: "ndx-capture"
blockedBy:
  - "181e4f01-676a-4b70-bd75-2c3c9aab28b8"
---

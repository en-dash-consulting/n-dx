---
id: "dd6614ed-782c-43d8-b86e-c755681035e1"
type: "task"
title: "Show quick review in the dashboard"
slug: "show-quick-review-in-the-dashboard"
summary: "People can turn quick review on or off from the dashboard and see what it found while a task runs."
description: "- **Robot Wrangler, Review section:** a switch and the number of reviewers, separate from the Off, Self and Pair cards because it works with each of them. packages/web/src/server/llm-review.ts holds the write checks.\n- **Prepare task:** a switch for one run, through packages/web/src/shared/run-options.ts and the command line it shows.\n- **Live run, Review tab:** the step's progress (reviewing, fixing, testing, checking), its findings with their outcomes, and what it cost.\n- **Hench settings page:** both fields in hench-config-fields.ts.\n\nWeb does not depend on hench, so the limits are copied and a test keeps the copies equal, as for the review rounds. Update docs/cli-ui-gap.md."
acceptanceCriteria:
  - "A user can turn the step on and set 1 to 5 reviewers from the dashboard, and an invalid value is refused with the message ndx config gives"
  - "Prepare task shows the setting and where it came from, and the command it prints runs the same thing"
  - "The live run shows the current stage and, at the end, each finding with its outcome and reason"
  - "A run without the step shows no empty quick review section"
  - "The screens work with a keyboard, on a phone width and in dark mode"
  - "A patch changeset is added for @n-dx/web"
priority: "medium"
tags:
  - "quick-review"
  - "pr-4"
source: "ndx-capture"
blockedBy:
  - "181e4f01-676a-4b70-bd75-2c3c9aab28b8"
---

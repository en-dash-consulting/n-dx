---
id: "f4f684bc-7c83-4800-93c9-2c744df92cf4"
type: "task"
title: "Turn quick review on for this repository"
slug: "turn-quick-review-on-for-this-repository"
summary: "The team uses quick review on its own work for a few weeks, then decides from real results whether to make it the default."
description: "**Accepted by the owner on 2026-12-31.** The replay missed its bar: 18 of the 53 known bugs gone, where at least 20 were needed. The owner accepted that result and asked for the pilot to start. The results are in `docs/analysis/quick-review-trials.md`.\n\nSet `hench.quickReview.enabled` to true in this repository's tracked config with `ndx config hench.quickReview.enabled true .`. No `ndx work` run can do it, because a run may not change the config it works under. Leave `hench.quickReview.reviews` at its default of 3.\n\nThe setting is not part of what a checkout trusts, and `ndx work` does not watch that file for changes between runs. So it applies to everyone as soon as they pull it, with no prompt, and each run then costs more: say so in the pull request. (An earlier version of this task said everyone would have to accept trust again. That was wrong.)\n\nThis repository sets no `rex.test` command, so a quick fix is tested only by the full test gate, and by nothing when a run skips the gate. The pilot starts that way. If a test command is set later, it has to finish in 30 seconds, because validation stops it there.\n\nThe pilot ends after four weeks or 20 runs with the step, whichever is later. Its report and the decision are a task of their own in this change."
acceptanceCriteria:
  - "The replay met its bar, or the owner accepted the result, before the setting is turned on"
  - "A follow-up item with an end date holds the report and the decision"
  - "Turning the setting off again needs only a config change"
priority: "medium"
tags:
  - "quick-review"
  - "pr-5"
source: "ndx-capture"
blockedBy:
  - "eae05daa-297e-4efe-8b84-565d32104d6a"
  - "b28eff81-571b-41db-bc3b-fef9eab22b97"
---

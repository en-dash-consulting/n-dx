---
id: "f4f684bc-7c83-4800-93c9-2c744df92cf4"
type: "task"
title: "Turn quick review on for this repository"
slug: "turn-quick-review-on-for-this-repository"
summary: "The team uses quick review on its own work for a few weeks, then decides from real results whether to make it the default."
description: "Set `hench.quickReview.enabled` to true in this repository's tracked config. The pilot ends after four weeks or 20 runs with the step, whichever is later.\n\nThen report, from the run records: findings per run and what happened to them, fixes undone, cost and time per run, and what an adversarial or human review still found afterwards. The team decides on that whether to make it the default, keep it opt-in or remove it."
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

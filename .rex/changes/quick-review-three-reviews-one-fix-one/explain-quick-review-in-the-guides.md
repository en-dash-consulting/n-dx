---
id: "eae05daa-297e-4efe-8b84-565d32104d6a"
type: "task"
title: "Explain quick review in the guides"
slug: "explain-quick-review-in-the-guides"
summary: "The guides say what quick review does, what it costs, and when to add an adversarial review as well."
description: "Update docs/guide/configuration.md, docs/packages/hench.md, docs/guide/dashboard-walkthrough.md and the Review modes section of packages/hench/AGENTS.md.\n\nSay plainly: it is a first pass and does not replace adversarial review; it adds about $1.30 and a few minutes to a change like the ones in the trials; and it can undo its own fix. Put the trial's method and results in docs/analysis/quick-review-trials.md, with its limits."
acceptanceCriteria:
  - "The configuration guide covers both settings, both flags, the saved task setting and their order"
  - "The guide says when to use quick review alone and when to add a self or pair review"
  - "The trial's method, results and limits are in the repository"
  - "No guide presents the cost or the bug counts as a promise"
priority: "medium"
tags:
  - "quick-review"
  - "pr-5"
source: "ndx-capture"
blockedBy:
  - "dd6614ed-782c-43d8-b86e-c755681035e1"
---

---
id: "b28eff81-571b-41db-bc3b-fef9eab22b97"
type: "task"
title: "Replay the trial on the built step"
slug: "replay-the-trial-on-the-built-step"
summary: "The finished feature is run on the same six past changes as the trial, to show that it does at least as well before the team starts using it."
description: "The trials ran from scripts, and never ran the check, the repair or the undo. Run the built step once on throwaway copies of the six original commits, with the same model, and count the known bugs with the same tests.\n\nThe bar, set before the run:\n\n- at least 20 of the 53 known bugs are gone (the trial's version removed 22);\n- no existing test is newly failing;\n- the average cost is at most $1.60 a pull request.\n\nIf it misses the bar, find out why before the pilot. This costs about $8 to $10 in model usage, so ask for a go-ahead first. Nothing is pushed to the six pull requests."
acceptanceCriteria:
  - "The owner has approved the spending before the replay starts"
  - "The bar is not changed after the first result is known"
  - "Bugs gone, newly failing tests, cost, time, repairs and undos are reported for each pull request, including any that miss the bar"
  - "The results are added to docs/analysis/quick-review-trials.md"
priority: "high"
tags:
  - "quick-review"
  - "pr-5"
source: "ndx-capture"
blockedBy:
  - "dd6614ed-782c-43d8-b86e-c755681035e1"
---

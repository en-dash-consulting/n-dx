---
id: "f9a02bd3-0b9f-4fcd-bd56-62fc8867b4da"
type: "task"
title: "Record the quick review and its cost on the run"
slug: "record-the-quick-review-and-its-cost"
summary: "Every finding, what happened to it and what the step cost are saved with the run, so the team can judge whether it is worth its price."
description: "Add a `quickReview` block to the run record: reviewers asked for and usable, model, files left out, findings with their outcome and reason, how many reviewers reported each file and title, time taken, tokens, and later the results of the fix and the check. Declare it in validate.ts, because zod drops keys it does not know.\n\nWrite the full findings next to the review reports, in `.hench/reviews/<run-id>-quick.json`. `hench review pending <run>` lists deferred quick findings with ids the capture command accepts, beside those of the review pass.\n\nCharge the calls to the run with `chargeSpawnToRun`'s two halves, per turn and in total, so `ndx usage` prices them. The spend gate's `currentRunUsd` counts only the executor and `run.reviewSpend` today, so the quick step's spend has to be added there."
acceptanceCriteria:
  - "A run record with a quickReview block survives a save and a load unchanged, and an older record without one still loads"
  - "ndx usage includes the quick reviewers' tokens at the review model's price"
  - "A run cost limit that the quick reviewers would pass stops the step before the next call"
  - "hench review pending lists deferred quick findings, and one of them can be captured to the PRD"
  - "The run summary prints how many findings there were, what happened to them, and what the step cost"
priority: "high"
tags:
  - "quick-review"
  - "pr-2"
source: "ndx-capture"
blockedBy:
  - "d89cf879-9011-4ad2-96eb-28f941ee256b"
---

---
id: "ea45ac8c-118e-4a62-a874-1715d78a6597"
type: "task"
title: "Add what is building, what is ready to try and what was kept"
slug: "add-what-is-building-what-is-ready-to"
summary: "The new pages can follow a build stage by stage, reviewers included, and tell a result nobody has decided on from one that was kept."
description: "Extend the state answer with `run`, `step` progress, `review`, `problem` and `save`, from hench's run records and event streams, read the way the server's live routes already read them (never a second parser).\n\nStages come from recorded events and the run's `quickReview.stage`: looking, building, reviewing, fixing, checking, second opinion (the review pass with another vendor), testing, saving. A stage with no record is not shown as done: leave it out. `log` lines are the recorded activity in plain words, newest last, at most 40 a step. Each quick reviewer is a `review` with its findings as `problem`s: fixed, later (deferred), not a problem (dropped), with the recorded reason. `undone` says the fix was undone, and why. `step` seconds are measured, not estimated.\n\nA request with a live run is `building`; with a finished run whose work is committed and nobody has decided, `trying`; decided, `kept`. Until the keep act exists (a later change), a change that is applied or was closed before this shipped counts as kept, and one whose last run finished in the last 14 days and is not applied counts as trying. Put that rule in one function with tests. A failed or stuck run gives the request `trouble` (one sentence) and `troubleWhy`, from the diagnosis the server already makes. Add `lines` (AgreedLine[]): `test` only when a criterion is mapped to a test that passed in the recorded gate, else `you`; and `where` (WhereItIs) from whether the commit is on the upstream branch, without a network call."
acceptanceCriteria:
  - "A live run's request is building, with its stage, its log and its reviewers as recorded, and nothing for stages that were not recorded"
  - "A quick review's findings appear once each with their recorded outcome and reason"
  - "A finished run nobody decided on is trying, and an applied change is kept, by one tested rule"
  - "A failed run gives one plain sentence of trouble and no stack trace, path or command"
  - "A line of the agreed list is marked test only when a recorded passing test maps to it"
  - "Reading 500 run records adds under 200 ms to a warm answer, measured in a test or stated with the measurement"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "dedcc14e-1397-437f-bf02-6783927efe37"
---

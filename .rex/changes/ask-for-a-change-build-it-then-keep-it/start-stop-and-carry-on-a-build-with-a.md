---
id: "629baa69-f8e3-450a-b4c4-14ab0de3d256"
type: "task"
title: "Start, stop and carry on a build with a way on from every refusal"
slug: "start-stop-and-carry-on-a-build-with-a"
summary: "Build now always leads somewhere: the build starts, waits its turn, or the page says the one thing in the way."
description: "`build-now`, `stop-build` and `carry-on` over the execution and queue routes the dashboard already uses, never a second way to start a run. All steps of the request run in order, one task at a time, and the build is one build to the person.\n\nBefore starting, turn each thing that would refuse a run into a Need with ways on: trust (says in plain words what the project would let the AI run that is wider than normal, and offers `build-now` only after the person trusted the folder in the app's own trust question, which exists as a route; never accept trust as a side effect), sign-in, plan-limit (with when it resets), busy (queued, which is a success, with its place), unsaved-work (says a save point keeps it safe; until save points exist, offers to build anyway for this build only) and no-tests (build without an automatic check, this build only). `without` never changes saved settings. Map every refusal the start route returns; an unknown one gives one honest sentence and a way back.\n\nStop ends the run the way the dashboard does and leaves the request set aside with what it had done; carry-on starts again from the first unfinished step. The quick review follows the project's own setting; do not turn it on here."
acceptanceCriteria:
  - "On a trusted, clean project build-now starts a run and the request is building in the next answer"
  - "Each refusal the start route can give is mapped, with a test per refusal, and none contains a command"
  - "A full machine answers ok with the request queued"
  - "without affects this build only; the saved settings are byte for byte the same after"
  - "stop-build leaves the finished steps saved and the request set aside, and carry-on starts at the first unfinished step"
  - "Trust is never recorded by build-now"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "0507f0b4-3cd2-4d55-86ad-ed3a51dede75"
  - "ea45ac8c-118e-4a62-a874-1715d78a6597"
---

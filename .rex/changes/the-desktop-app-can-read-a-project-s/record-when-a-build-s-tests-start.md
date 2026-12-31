---
id: "c54cf999-ed98-4b5c-a062-87410e8c321f"
type: "task"
title: "Record when a build's tests start"
slug: "record-when-a-build-s-tests-start"
summary: "The page can truthfully say a build is running its tests, from the moment they start."
description: "hench writes an event when the full test gate has ended and none when it begins, so a build whose tests have been running for ten minutes still shows the stage before. Write one when it begins, and let the state answer say \"testing\" from it.\n\nhench:\n\n- A new kind in `packages/hench/src/store/run-events.ts`, `gate_started`, with a plain summary (\"Running the full test suite\") and the command as `detail`. Not a second `gate` event: that kind means a verdict, and a reader that finds no `ok` on it reads a failure.\n- It is written once for each attempt of the gate, right before the gate's first command starts, and never when the gate has nothing to run. `runTestGate` in `packages/hench/src/tools/test-runner.ts` returns early when no file changed, and its command can first wait for its turn (`validationSlot`). So let it take an `onStart` that it calls once, after that wait and before its first command, and let `shared.ts` (the attempt loop near line 4068) write the event there. The re-run of failed suites inside one attempt adds none.\n- A run that skips the gate, or whose gate has nothing to run, writes nothing.\n- Keep out of the quick review's files (`quick-review-step.ts`, `quick-reviewer-call.ts`, `pair-review-rounds.ts`): another session is working on them and knows this task takes this event. The checks the quick review runs on its own fix are not this gate.\n\nThe answer:\n\n- `packages/web/src/server/app/run-log.ts` reads `gate_started` as the stage \"testing\" with the line \"Started the tests\". `stageNow` in `builds.ts` already lets a recorded \"testing\" win over what the quick review left behind; prove it with a test and change it only if it does not hold.\n- After the gate ends the stage stays \"testing\" until something later is recorded, as today. A run that ends in the middle of its tests shows what its record says and not \"testing\".\n- \"testing\" here means that tests are running, never that they passed: what may be called tested still needs the recorded pass (`run.gate`).\n- The dashboard's own Work tab prints an event's summary as it is, so it needs no change. Check that it does, in `live-task-model.ts`, and do not edit the Review section or `live-review-model.ts`."
acceptanceCriteria:
  - "The event is on record before the gate's first test command starts, once for each attempt"
  - "The state answer says \"testing\" from then until something later is recorded, also after a quick review"
  - "A run without a gate, one that skips it, and one whose gate has nothing to run record nothing"
  - "The event alone never makes anything count as tested"
  - "An events file from before this change is read as before"
  - "The dashboard's live run still draws every event, with the new one as a plain line"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "9e331c61-7158-41d7-89b5-e6709a5229d7"
  - "2c3f990b-07f5-47f1-9c86-a3be1831e929"
---

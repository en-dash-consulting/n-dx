---
id: "48d4d1d7-6e39-4429-ba8f-4d0d34a24367"
type: "task"
title: "Check the fix with one last review"
slug: "check-the-fix-with-one-last-review"
summary: "A fresh reviewer looks only at what the fix changed, because in the trials fixes often brought in new problems."
description: "Of the 18 real findings in the trial's second adversarial rounds, 6 were caused by an earlier fix, so a fix is not left unreviewed.\n\nAfter validation passes, start one quick reviewer with the task brief, the findings the fix was asked to handle, and the diff of the fix alone. It answers two questions: is each finding really fixed, and did the fix break anything? Use the same tool-free call as the first reviewers.\n\n- A must-fix finding uses the step's one repair if it is still available. Validation and the check then run again.\n- A must-fix finding with no repair left undoes the fix, as in the task before this one.\n- A should-fix finding is deferred. It never starts another fix.\n\nThe most a step can start is therefore the reviewers, two fix sessions and two checks. This part was not in the trials, so its prompt is new. Keep it close to the reviewer prompt and measure it in the replay."
acceptanceCriteria:
  - "The check gets only the fix's own diff and the findings it was meant to handle"
  - "A must-fix finding from the check leads to one repair, then validation and one more check"
  - "No step starts more than two fix sessions and two checks"
  - "A should-fix finding from the check is deferred and starts no session"
  - "If the check cannot run, the fix is kept because its tests passed, and the summary and the run record say it was not checked"
  - "A task with a planted should-fix bug ends with the bug fixed and the check recorded as passed, in an integration test with a fake vendor CLI"
  - "While the step runs, the saved run record names its current stage (reviewing, fixing, testing or checking) and is saved at each change of stage, so a screen can show it; once the step ends, no stage is left on the record"
priority: "high"
run: {"tier":"heavy","reviewMode":"pair"}
tags:
  - "quick-review"
  - "pr-3"
source: "ndx-capture"
blockedBy:
  - "dcf5ab79-9869-4608-97d9-a8ec85c5592f"
---

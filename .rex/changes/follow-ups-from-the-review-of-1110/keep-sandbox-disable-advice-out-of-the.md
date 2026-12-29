---
id: "78b20cb7-6021-4bd2-acf5-ca8d3ae55269"
type: "task"
title: "Keep sandbox-disable advice out of the next run's brief"
slug: "keep-sandbox-disable-advice-out-of-the"
description: "The vendor-transient summary becomes the task's failureReason (run-verdict.ts:224-226; run-diagnosis.ts fillFailureReason), and planning/brief.ts:722-735 injects it into the next brief as 'Previous attempt failed — do not repeat it … take a different approach'. The new text tells the agent to run with NDX_SANDBOX=off, and because the task is now pending the next autonomous run gets it at once."
acceptanceCriteria:
  - "A sign-in failure's verdict text does not reach the next run's brief as an instruction to the agent"
  - "No brief tells the agent to turn the sandbox off"
priority: "medium"
source: "ndx-adversarial-review"
---

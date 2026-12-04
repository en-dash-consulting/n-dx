---
id: "d9742bf3-d9a0-4a84-93b2-61dcd618219c"
type: "change"
title: "A failed run reports the error that stopped it, and model or vendor changes are plain notices"
slug: "a-failed-run-reports-the-error-that"
summary: "When a run fails, the dashboard quotes the run's output from the top, so an unrelated notice about a changed model reads as the cause. This makes the failure reason the actual error, and makes a changed model or vendor a plain notice that the run is carrying on with the new one."
intent: "`packages/web/src/server/routes-hench.ts` writes the `task_execution_failed` detail as `\"<title>\" failed (exit N): <run output>`, and that output starts with `Warning: model changed since last run (was: X, now: Y)` from `packages/llm-client/src/vendor-header.ts`, ahead of the real `Error ...` line. The notice never blocks a run, but its wording and position make it look like the failure. Observed on a run that was in fact stopped by the sandbox gate on Windows. No notice exists for a changed vendor."
acceptanceCriteria:
  - "When a run exits non-zero, the failure detail in the execution log and dashboard leads with the error that stopped the run, not with a warning or notice line."
  - "A run whose resolved model differs from the last run's proceeds, and prints one notice naming the previous and current model and saying the run uses the current one."
  - "A run whose vendor differs from the last run's proceeds and prints the same kind of notice naming the previous and current vendor."
  - "When both vendor and model differ, the run proceeds and one notice names both changes."
  - "The notice is not labelled \"Warning\" or \"Error\" and never changes the run's exit code."
  - "A model or vendor that differs only because the task's saved run settings chose it is reported the same way and does not stop the run."
touches:
  - "2e136c81-64ea-4b4f-96ad-d070f98665e1"
priority: "medium"
tags:
  - "hench"
  - "web"
  - "llm-client"
  - "run-output"
source: "ndx-capture"
---

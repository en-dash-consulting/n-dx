---
id: "186d6cf8-3e90-40c3-bbba-c0c007f70193"
type: "task"
title: "Refuse --quick-review before --reset-deferred changes an automatic run's tasks"
slug: "refuse-quick-review-before-reset"
summary: "Asking for quick review on a connection that cannot run it was refused only after the deferred tasks had been reset and committed. It is now refused first, also when no task is named."
description: "Review comment on PR 2, reproduced: `cmdRun(dir, { auto: \"true\", \"reset-deferred\": \"true\", \"quick-review\": \"true\" })` in an API project throws the provider refusal, but the task is already `pending` and HEAD has moved. `refuseQuickReviewForNamedTask` (`packages/hench/src/cli/commands/run.ts`) returns at once when no `--task` is given, and `resetDeferredAndCommit` runs before `runOne`'s `beforeClaim` check.\n\nBefore anything is written, resolve the task the invocation would take first, as if the reset had happened (`wouldResetIds`), and make the same check on its settings. Use the selection the run itself uses, not a second copy of its rules: the run queue first, then the epic, tag, assignee, `--require-unblocked` and claims filters, and the command line's own settings over the task's. Cover `--auto`, `--loop`, `--iterations` and `--epic-by-epic`. When no task can be selected, do nothing here, so the run reports it as it does today. Reading must not claim, dequeue, write or print a selection twice. Keep the checks `runOne` makes for later tasks.\n\nRename the function if \"named task\" is no longer true.\n\nTests in `tests/integration/quick-review-provider.test.ts`: the reproduction above, for each of the four modes, leaves the status `deferred`, HEAD and the run queue unchanged and holds no claim; a queued CLI task ahead of an API one is not refused; a task saved on the CLI provider in an API project still runs after its reset."
acceptanceCriteria:
  - "A refused automatic run leaves every task's status, HEAD and the run queue unchanged"
  - "The task checked is the one the run would take first, queue and filters included"
priority: "medium"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-2"
source: "ndx-capture"
---

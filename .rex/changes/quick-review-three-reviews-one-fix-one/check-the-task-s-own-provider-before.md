---
id: "707637a9-d6fa-4077-a1d1-9c23d3581518"
type: "task"
title: "Check the task's own provider before refusing --quick-review"
slug: "check-the-task-s-own-provider-before"
summary: "Asking for a quick review could be refused for a task that is set up to support it, even though the preview said it would run. The preview and the real run now agree."
description: "With `hench.provider: api` and a task whose saved `run.provider` is `cli`, `ndx work --task=<id> --quick-review --resolve` reports quick review on, and the real run throws. `cmdRun` in `packages/hench/src/cli/commands/run.ts` checks `invocationSettings.quickReviewError`, and those settings are resolved without the task.\n\n**Build**\n\n- `runOne` already checks `settings.quickReviewError` with the task's own settings, before anything is spawned. Let that check decide.\n- Keep the early refusal in `cmdRun` when the task cannot change the answer: the provider came from the command line, which outranks a task's saved one.\n- A task that really resolves to the API provider is still refused, with the same message, before a session starts, before the task is claimed or its status changes, and before a run record is written. Check the order in `runOne` and correct it if it is not so.\n- In `--loop`, `--iterations`, `--epic-by-epic` and `--auto`, the refusal ends the invocation with its message, as the early one did. It must not be counted as a failed attempt of the task, and must not be repeated for task after task.\n- Leave `reviewPairError`, `provider.error` and the other checks beside it as they are.\n\n**Tests** next to the existing ones for `--quick-review` and `--resolve`: the preview and the run agree for `hench.provider: api` with a task saved as `cli`, and for the reverse; `--provider=api --quick-review` is refused at once; a loop over a task on the API provider stops with the message and leaves the task as it was. Do not call a real vendor.\n\n**Changeset:** one patch changeset for `@n-dx/hench`. Do not touch `quick-review.ts` or `packages/llm-client`."
acceptanceCriteria:
  - "A task saved with the CLI provider runs quick review when the project's provider is the API"
  - "A task on the API provider is still refused, before any session, claim or status change"
  - "--resolve and the real run give the same answer in both directions"
priority: "high"
tags:
  - "quick-review"
  - "review-fixes"
  - "pr-2"
source: "ndx-capture"
---

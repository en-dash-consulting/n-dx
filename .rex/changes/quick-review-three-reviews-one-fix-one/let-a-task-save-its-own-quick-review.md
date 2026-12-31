---
id: "181e4f01-676a-4b70-bd75-2c3c9aab28b8"
type: "task"
title: "Let a task save its own quick review choice"
slug: "let-a-task-save-its-own-quick-review"
summary: "One task can use quick review, or skip it, whatever the project's setting says."
description: "Add an optional `quickReview` boolean to the task's saved `run` block, beside `review` and `reviewMode`: RUN_SETTINGS keys in packages/rex/src/schema/v1.ts and validate.ts, the add_item and edit_item tools, and the resolver in hench. The MCP argument schemas are frozen from 1.0.0, so the key is optional and additive, nothing else in the schema moves, and the tools/list snapshot changes on purpose.\n\nThe number of reviewers stays a project setting.\n\nA saved `false` is honoured as well as a saved `true`. The resolver lets some saved settings only tighten what the operator set (permission mode, budgets, test gate, review mode). Quick review is not one of them: it is an extra step that never decides whether a task passes, so turning it off for a small task lifts no gate. Say so in one sentence where resolveTaskRunSettings documents that rule.\n\nA saved `true` on a provider that cannot run the step is skipped with a warning, like the project setting is today, and names the task as the source."
acceptanceCriteria:
  - "add_item and edit_item accept run.quickReview as true or false, and the tools/list snapshot differs by that key only"
  - "A saved value outranks the project setting and loses to a flag, and --resolve names task.run as its source"
  - "A saved value that cannot be honoured is skipped with a warning and never stops a loop"
  - "A task saved without the key reads and runs exactly as before"
  - "Patch changesets are added for @n-dx/rex and @n-dx/hench"
priority: "medium"
tags:
  - "quick-review"
  - "pr-4"
source: "ndx-capture"
blockedBy:
  - "48d4d1d7-6e39-4429-ba8f-4d0d34a24367"
---

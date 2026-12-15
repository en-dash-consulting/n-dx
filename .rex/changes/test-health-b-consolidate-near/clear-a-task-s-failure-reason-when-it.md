---
id: "dd9de737-9e09-4560-b3b6-238d951ea702"
type: "task"
title: "Clear a task's failure reason when it is completed"
slug: "clear-a-task-s-failure-reason-when-it"
summary: "A task that failed its test gate and was later closed keeps its old failure message in the committed PRD, so finished work reads as if it still has failing tests. This removes the stale message when the task is completed."
description: "Completing a task leaves its `failureReason` in `state.yaml`. The CLI update command sets the reason only on a move to failing and never removes it; the MCP `update_task_status` tool is reported to behave the same way (relayed, not checked when this was written).\n\nThree tasks on the Test health A branches were closed by hand after a sandboxed gate timed out, and each still carries text such as \"Test gate failed … Failing tests (30)\" beside `status: completed`.\n\nThe dashboard is reported to show the reason only for failing tasks, so the residue is invisible there but is public in the committed state file.\n\nHench puts a task's `failureReason` into its brief (`packages/hench/src/agent/planning/brief.ts`). A completed task that is reopened would hand the agent a failure from a gate that no longer applies.\n\nHench already has a helper that sets or clears the reason without touching status (`packages/hench/src/tools/rex.ts`), so clearing is an existing operation; this task makes completion do it.\n\nOpen point for whoever works it: re-completing a task may change its `completedAt`. If it does, the cleanup of the three existing tasks may be a one-off, with the reason stated in the commit."
acceptanceCriteria:
  - "Moving a task to completed through `rex update`, the MCP `update_task_status` tool or the dashboard removes its `failureReason` from `state.yaml`"
  - "A task moved to failing still records its reason, and a move between other statuses leaves an existing reason alone"
  - "The execution log entry for the completion keeps the cleared reason's text, so the history is not lost"
  - "The three completed tasks under Test health A that carry stale reasons are cleared through rex, not by hand-editing `state.yaml`, and their `completedAt` is unchanged or the change is stated"
  - "A test at the rex store level covers set, keep and clear, and the change carries a patch changeset for @n-dx/rex"
priority: "low"
tags:
  - "rex"
  - "prd-state"
source: "ndx-capture"
---

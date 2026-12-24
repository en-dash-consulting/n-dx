---
id: "46ade9c9-d2a6-4be6-b8c7-0e5827ee9e3d"
type: "task"
title: "Keep each task's delivery branch when changes are merged, moved or reshaped"
slug: "keep-each-task-s-delivery-branch-when"
shortTitle: "Keep delivery branch through merge and move"
summary: "Tasks assigned to a branch should stay assigned when the plan is reorganised. Today, merging two changes can quietly drop the branch one of them was on, so its tasks fall out of that branch's work."
description: "A task's effective branch is its own delivery.branch, else its change's (packages/rex/src/core/work-set.ts). mergeChanges in packages/rex/src/core/merge.ts carries touches, placement and aliases onto the target (carryTouches, carryPlacement, carryAliases) but not delivery, so an absorbed change's branch is lost for the open tasks that inherited it. Fix with a carry step in mergeChanges, before mergeItems: write an absorbed change's delivery onto each of its open tasks that has none, so every task's effective branch is unchanged by the merge. An absorbed change with no open tasks passes its branch to the target only when the target has none; when the target names a different branch, the target keeps its own and the merge result says which branch was dropped. Also pin with tests that move_item (reparenting a task to another change) and reshape reparent keep a task's own delivery row (prd-model-writer.ts carries a moved node's previous state row keys, so this probably already holds) and that a task moved under a change with a branch, having none of its own, then inherits that change's branch. merge_items over MCP and the CLI merge both go through mergeChanges. Archive needs nothing: an archived item leaves the set."
acceptanceCriteria:
  - "Merging a change with a delivery branch into one without keeps every open task's effective branch"
  - "An absorbed task-less change's branch passes to a target with none; a target with a different branch keeps its own and the merge result names the dropped branch"
  - "Tests pin that move_item and reshape reparent keep a task's own delivery"
  - "rex branch show lists the same tasks before and after such a merge"
  - "Existing merge, move, reshape and work-set tests pass unchanged"
priority: "medium"
run: {"models":{"claude":"claude-opus-5-5"}}
tags:
  - "rex"
  - "work-sets"
---

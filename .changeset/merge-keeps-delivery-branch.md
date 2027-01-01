---
"@n-dx/rex": patch
---

Merging changes no longer takes tasks off their branch. `rex branch show` lists the same tasks before and after MCP `merge_items` or a `rex reshape` merge.

Before, a task that was on a branch only through its change lost that branch when the change was merged into another. Now each unfinished task, and each unfinished change with no tasks, keeps that branch as its own. An absorbed change with no tasks gives its branch to the surviving change if the survivor is on no branch. If the survivor is on a different branch, it keeps that branch, and the merge result names the dropped one under `droppedDeliveries`.

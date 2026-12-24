---
id: "539b83b4-bb39-4240-bb37-7fba683cd698"
type: "task"
title: "Work sets: an assigned task whose status becomes blocked keeps the set open, not finished"
slug: "work-sets-an-assigned-task-whose"
description: "From the 2026-12-11 adversarial review of #1010 (inline comment on packages/rex/src/core/work-set.ts:294). Assign a pending task to a branch, then set its status to blocked. Its delivery row still makes hasAssignments true, but the filter at work-set.ts:294 removes it from ids. With that task alone, rex branch show reports the set finished and ndx work --loop takes its successful finished path. The earlier fix (15984ff5) covers pending tasks waiting on an open dependency, which stay in ids. Keep assigned unfinished units visible and let selection explain why an explicitly blocked unit cannot run."
acceptanceCriteria:
  - "An assigned unit that is not finished, including one whose own status is blocked, stays in the work set's ids; only finished units leave it."
  - "With only such a unit in the set, rex branch show, rex next, MCP get_next_task and ndx work (single, --auto, --loop and --plan-queue) report the set as blocked, name the unit and its status as the reason, and neither say it is finished nor exit as a success."
  - "A test drives an assigned task from pending to blocked through the work-set reader and the ndx work loop path."
  - "The hench to rex gateway adds no export; the scoped rex and hench work-set suites and the root policy suites pass."
priority: "high"
source: "ndx-adversarial-review"
---

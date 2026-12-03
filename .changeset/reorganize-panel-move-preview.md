---
"@n-dx/web": patch
---

The dashboard's Reorganize panel now draws each proposed move: the item, the parent it leaves, the parent it joins, and the action by name (`Move to <parent>`).

`GET /api/rex/reorganize` adds a `move` block (item, from and to parent ids and titles) to structural move and LLM reparent proposals, and each structural proposal's `reason`, which the picture shows as why the move was suggested. A move rex has no target for yet keeps its affected-items line, and an LLM reparent to a parent the PRD does not hold carries no move block, so its card shows only the reason.

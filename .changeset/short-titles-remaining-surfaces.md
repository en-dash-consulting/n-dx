---
"@n-dx/web": patch
"@n-dx/rex": patch
---

Short titles now show on the dashboard's `Runs` list, on Live's stuck and finished runs, and in Ready next and the run-plan card; more ways of creating an item now get one written.

A row shows the task's stored short title with the full title as its tooltip, and the full title where there is none. Run rows take the short title from the PRD as it is now, so a run whose task has since been removed keeps the title it recorded. `GET /api/hench/runs` and `GET /api/live` add an optional `taskShortTitle` beside `taskTitle`, which is unchanged. On a legacy v1 PRD, accepting proposals on the dashboard and `rex recommend --accept` now have a short title written for each new item whose title runs past ten words, as do the dashboard's capture actions and items a Sidecar change-set card writes, all behind `rex.generateShortTitles`. Subtasks an `ndx work` run adds to its own task still get none.

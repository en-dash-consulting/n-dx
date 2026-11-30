---
"@n-dx/web": patch
---

Work's Statistics now opens on a carousel of trend charts: task completion per day or per sprint, run error rate, throughput and tokens per completed task, with the PRD totals below.

Sprint length is a new setting, `web.sprintDays` (default 14 days, 1 to 90), under Settings › Project › Dashboard or `ndx config web.sprintDays <days>`. Sprints end today and count back from it.

The status breakdown and priority distribution moved off the Statistics tile; the tile's Open still shows them in the full Rex dashboard. The charts read a new `GET /api/hench/trends` route, which counts completed tasks from the PRD and finished runs from the hench runs directory per UTC day.

---
"@n-dx/web": patch
---

Live's Ready next shows a note to run `ndx migrate` on a v1 PRD instead of an error.

The queue planner plans v2 PRDs only. On a v1 project `GET /api/hench/plan-queue` now answers `200 { "layout": "v1" }` without spawning `ndx work --plan-queue`, rather than a 500 that the browser logged as a failed request. The Sidecar's `propose_run_plan` gets the same reason as text. A planner failure on a v2 PRD is still a 500.

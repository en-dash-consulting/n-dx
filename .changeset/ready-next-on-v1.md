---
"@n-dx/web": patch
---

Live's Ready next shows a note instead of an error: run `ndx migrate` on a v1 PRD, or `ndx init` when the project has no PRD.

The queue planner plans v2 PRDs only. On a v1 project `GET /api/hench/plan-queue` now answers `200 { "layout": "v1" }`, and with no PRD `200 { "layout": "none" }`, without spawning `ndx work --plan-queue`, rather than a 500 that the browser logged as a failed request. The Sidecar's `propose_run_plan` gets the same reason as text. A planner failure on a v2 PRD is still a 500.

These answers apply only when hench plans from the project's own rex folder. When hench's `rexDir` (in `.hench/config.json`, or `hench.rexDir` in `.n-dx.json` or `.n-dx.local.json`) points elsewhere, or cannot be read, the planner is asked, so a v2 PRD kept in a custom folder shows its plan.

---
"@n-dx/hench": patch
---

`ndx work` runs with pair-review fix rounds now reach `hench.maxCostUsdPerRun` and `hench.maxCostUsdPerDay` sooner, because the cost of each fix session counts toward both limits.

Action needed: if you set either limit close to what runs with fix rounds cost, raise it with `ndx config hench.maxCostUsdPerRun <usd> .` or `ndx config hench.maxCostUsdPerDay <usd> .`.

Before, a run's spend counted the executor's work and the reviews but left out the sessions that fix what a reviewer found, so the run could start another session after passing a limit.

When a limit stops a fix session or a later review, the run fails, its review result names the limit, and the task is not completed. The work is kept. With `--review-optional` the run can still complete if the limit stopped a review, but not if it stopped a fix session, because must-fix findings are still open.

Runs without fix rounds count the same usage as before. The rounding fix also applies to them when their spend lands exactly on a limit.

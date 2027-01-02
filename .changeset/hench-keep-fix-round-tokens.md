---
"@n-dx/hench": patch
---

Token totals of new `ndx work` runs with a review can be higher than before, because every review and fix session now stays in the total.

While a run was active, its record was refreshed every 30 seconds from the main work session alone, which dropped the review and fix sessions already added. In two real runs about half of the tokens were missing. This affected runs with fix rounds, runs that waited for approval under `--approve-diff` after their review, and runs whose reviewer was resumed once to write its report.

The higher numbers show in the token counts of PRD items and of runs in the dashboard, in the `ndx usage` totals, in `hench show` and `hench status`, and in the token budgets n-dx suggests from past runs.

Costs by model do not change, because they come from the per-turn rows, which were complete. `hench.tokenBudget` is enforced as before, on the task's work before its review. Runs already saved keep their old, lower totals.

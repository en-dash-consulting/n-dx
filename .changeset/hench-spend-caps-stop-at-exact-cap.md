---
"@n-dx/hench": patch
---

An `ndx work` run whose spend lands exactly on `hench.maxCostUsdPerRun` or `hench.maxCostUsdPerDay` now stops there.

Before, rounding in the sum of session prices could leave the total a tiny fraction of a cent below the limit, so one more session or model request could start. Spend within a billionth of a limit now counts as having reached it.

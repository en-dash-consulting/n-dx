---
"@n-dx/hench": patch
"@n-dx/llm-client": patch
"@n-dx/rex": patch
"@n-dx/web": patch
---

A run reviewed by another model now shows that model's price for the review in PRD item costs and dashboard costs.

Those costs priced the whole run at the run's own model, so they could differ from the spend caps for the same run. Each turn is now priced at the model that used it, and any usage no turn covers is priced at the run's model. `ndx usage` and the dashboard's utilization page now use that rule for uncovered usage too; before, `ndx usage` priced it at a default rate and the utilization page left it out of the cost.

Costs of runs already recorded change with this. Token counts do not.

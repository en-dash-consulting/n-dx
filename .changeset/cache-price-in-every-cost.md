---
"@n-dx/llm-client": patch
"@n-dx/rex": patch
"@n-dx/sourcevision": patch
"@n-dx/web": patch
---

Costs of new Claude usage in `ndx usage`, `ndx analyze` and the dashboard are higher, because 1-hour cache writes are now charged at 2x the input price.

They were priced at the 5-minute rate, 1.25x the input price. Usage recorded before this change does not say how long a cache write was kept, so it keeps the 5-minute price. Token counts and token budgets are unchanged. A dollar budget (`budget.cost` in the rex config) may be reached sooner.

The cost of a PRD item, as `get_token_usage` reports it, now includes the cache tokens of runs saved by `ndx work`. Those were counted as tokens but cost nothing, so item costs rise for older runs too. The dashboard's cost for an analysis in progress now includes cache tokens as well.

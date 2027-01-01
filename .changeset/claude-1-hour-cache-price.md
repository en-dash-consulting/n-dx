---
"@n-dx/hench": patch
"@n-dx/llm-client": patch
---

`hench.maxCostUsdPerRun` and `hench.maxCostUsdPerDay` now charge Claude's 1-hour cache writes at 2x the input price, so new Claude runs reach a spend cap sooner.

Action needed: if a run now stops at its cap too early, raise it, for example with `ndx config hench.maxCostUsdPerRun <usd> .`.

Anthropic bills a cache write kept for 5 minutes at 1.25x the input price and one kept for 1 hour at 2x. The Claude CLI uses the 1-hour cache for its main conversation, and n-dx priced every write at the 5-minute rate. Run records and `hench record` now store the 1-hour share as `cacheCreation1hInput`, a part of `cacheCreationInput` that changes the price only. Token totals, `hench.tokenBudget` and printed token counts stay the same.

Older records do not have the share and keep the 5-minute price. Codex, OpenAI and Google costs are unchanged.

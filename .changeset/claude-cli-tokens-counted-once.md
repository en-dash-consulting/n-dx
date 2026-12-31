---
"@n-dx/hench": patch
"@n-dx/llm-client": patch
---

Token counts and costs shown for new Claude CLI runs of `ndx work` are lower than before, often about half, because each session's tokens are now counted once.

Action needed: if you tuned `hench.tokenBudget` or a spend cap such as `hench.maxCostUsdPerDay` on the old numbers, lower it. The same value now allows more work.

The Claude CLI reports usage on each message and again as a total on its closing `result` line. Runs added the two together, so input and cache tokens counted twice. The `result` line now adds only what the messages left out, which is mostly output tokens: a message's own output count is a placeholder. Subagent tokens still count, and a session that ends without a `result` line still reports the usage of its messages.

Run records saved before this change keep their old, higher numbers, so totals that span the upgrade mix both. Codex runs are unchanged. Costs still price every cache write at the 5-minute rate, including writes kept for 1 hour.

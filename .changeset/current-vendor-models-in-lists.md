---
"@n-dx/llm-client": patch
"@n-dx/core": patch
"@n-dx/web": patch
---

`ndx init` and the dashboard's model lists now offer each vendor's current models, with prices for `ndx usage`.

Added: Claude `claude-fable-5-2` and `claude-haiku-5-5`; Codex `gpt-6.2-sol`, `gpt-6.2-astra` and `gpt-6.1-terra`; Google `gemini-4-carbon`, `gemini-4-neon`, `gemini-4-hydrogen`, `gemini-3.8-flash` and `gemini-3.6-flash`. Both new Claude models accept `llm.effort`. Default, tier and review models are unchanged.

Two price notes. `claude-sonnet-5-5` cache reads are now priced at $0.10 per million tokens, not $0.20, so cost estimates for cache-heavy runs drop. `gemini-3.8-flash` and `gemini-3.6-flash` are priced at their rates from January 1, 2027, which are double what Google bills through December 31, 2026.

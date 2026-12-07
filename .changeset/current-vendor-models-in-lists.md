---
"@n-dx/llm-client": patch
"@n-dx/core": patch
"@n-dx/web": patch
---

`ndx init` and the dashboard's model lists now offer each vendor's current models, and `ndx usage` has prices for them.

Models added to the lists:

- **Claude:** `claude-fable-5-2` and `claude-haiku-5-5`. Both accept `llm.effort`.
- **Codex:** `gpt-6.2-sol`, `gpt-6.2-astra` and `gpt-6.1-terra`.
- **Google:** `gemini-4-carbon`, `gemini-4-neon`, `gemini-4-hydrogen`, `gemini-3.8-flash` and `gemini-3.6-flash`.

This entry adds choices only. It does not change which model a project runs on.

Two prices to know about:

- `claude-sonnet-5-5` cache reads are priced at $0.10 per million tokens, not $0.20, so cost estimates for cache-heavy runs drop.
- `gemini-3.8-flash` and `gemini-3.6-flash` use the rates that start on January 1, 2027. Google bills half of that through December 31, 2026, so estimates for those two models read high until then.

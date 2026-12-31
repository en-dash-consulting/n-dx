---
"@n-dx/llm-client": patch
"@n-dx/core": patch
"@n-dx/hench": patch
"@n-dx/rex": patch
---

Claude now defaults to `claude-sonnet-5-6` for standard work and `claude-opus-5-6` for the heavy tier, the reviewer and the `opus` alias, at unchanged prices.

Action needed: `claude-opus-5-6` requires 30-day data retention. A zero-data-retention organization pins the previous model with `ndx config llm.tiers.claude.heavy claude-opus-5-5 .` and `ndx config llm.reviewModel claude-opus-5-5 .`.

Models you configured yourself are unchanged, and `claude-opus-5-5` and `claude-sonnet-5-5` stay selectable and priced. `ndx init` lists both 5.6 models, with Sonnet 5.6 recommended. Unrecorded models are now priced as Sonnet 5.6, at the same rates as before.

With no `llm.effort` rule, Claude API requests send `high` effort to `claude-opus-5-6` and `claude-opus-5-5` and none to other models, so the standard tier now runs Sonnet 5.6 at its API default of `medium`. Set an `llm.effort` rule to choose another level.

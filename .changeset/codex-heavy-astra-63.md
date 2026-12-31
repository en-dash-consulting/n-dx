---
"@n-dx/core": patch
"@n-dx/llm-client": patch
"@n-dx/hench": patch
"@n-dx/web": patch
---

`ndx work` now uses GPT-6.3 Astra by default for heavy Codex tasks and heavy reviews.

Action needed: If your account lacks GPT-6.3 Astra, run `ndx config llm.tiers.codex.heavy gpt-6.2-astra .` to keep the previous heavy default.

Standard work and routine reviews still use GPT-6.2 Sol. Light work still uses GPT-6 Luna. Existing model pins stay in effect.

---
"@n-dx/core": patch
"@n-dx/llm-client": patch
"@n-dx/web": patch
---

Claude and Google default models move to the current lineup, and `ndx init` and the dashboard no longer offer models the vendor has shut down or re-routed.

**New defaults** (a model you set yourself is not changed):

| Vendor | Light | Standard | Heavy |
|--------|-------|----------|-------|
| Claude | `claude-haiku-5-5` (was `claude-haiku-4-5`) | `claude-sonnet-5-5` | `claude-opus-5-5` |
| Codex | `gpt-6-luna` | `gpt-6.1-sol` | `gpt-6-astra` |
| Google | `gemini-3.5-flash-lite` | `gemini-4-hydrogen` (was `gemini-3.7-flash`) | `gemini-4-carbon` (was `gemini-2.5-pro`) |

The Google default model is now `gemini-4-carbon`, which costs more per token than `gemini-2.5-pro` did. The `haiku` alias now means `claude-haiku-5-5` and `fable` means `claude-fable-5-2`.

**No longer offered:** `gemini-2.5-pro`, `gemini-2.5-flash` and `gemini-3.7-flash`, which Google now routes to a different model, and `gpt-5.6-sol` and `gpt-5.6-terra`, which Codex switches to GPT-6 models. A project that still pins one of these keeps running on whatever the vendor routes it to, and past runs keep their recorded cost.

Codex defaults are unchanged. `gpt-6.2-sol` and `gpt-6.2-astra` can be selected, but `ndx work --provider=api` does not accept them yet, so they are not defaults.

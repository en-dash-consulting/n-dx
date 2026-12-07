---
"@n-dx/core": patch
"@n-dx/hench": patch
"@n-dx/llm-client": patch
"@n-dx/web": patch
---

Default models move to each vendor's current lineup, and `ndx init` and the dashboard no longer offer models the vendor has shut down or re-routed.

Action needed: none if you set your own models, because a model you set is not changed. If you rely on the defaults, runs now use the models below, and the Google default costs more per token than before. To pin a model, run `ndx config llm.<vendor>.model <model> .`, where `<vendor>` is `claude`, `codex` or `google`.

**New defaults**

| Vendor | Light | Standard | Heavy |
|--------|-------|----------|-------|
| Claude | `claude-haiku-5-5` (was `claude-haiku-4-5`) | `claude-sonnet-5-5` | `claude-opus-5-5` |
| Codex | `gpt-6-luna` | `gpt-6.2-sol` (was `gpt-6.1-sol`) | `gpt-6.2-astra` (was `gpt-6-astra`) |
| Google | `gemini-3.5-flash-lite` | `gemini-4-hydrogen` (was `gemini-3.7-flash`) | `gemini-4-carbon` (was `gemini-2.5-pro`) |

- The Google default model is now `gemini-4-carbon`, which costs more per token than `gemini-2.5-pro` did.
- The `haiku` alias now means `claude-haiku-5-5`, and `fable` means `claude-fable-5-2`.

**No longer offered**

- `gemini-2.5-pro`, `gemini-2.5-flash` and `gemini-3.7-flash`, which Google now routes to a different model.
- `gpt-5.6-sol` and `gpt-5.6-terra`, which Codex switches to GPT-6 models.

A project that still pins one of these keeps running on whatever the vendor routes it to, and past runs keep their recorded cost.

**Codex with `--provider=api`**

`ndx work --provider=api` with Codex now accepts `gpt-6.2-sol` and `gpt-6.2-astra` as well as `gpt-6.1-sol` and `gpt-6-astra`. The 6.2 pair comes from OpenAI's published model list and has not yet been run through this path. If a 6.2 run fails there, pin the earlier model with `ndx config llm.codex.model gpt-6.1-sol .`.

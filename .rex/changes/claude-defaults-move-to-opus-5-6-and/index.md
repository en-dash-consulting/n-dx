---
id: "096eacfa-e355-4994-9a54-2bcca1261640"
type: "change"
title: "Claude defaults move to Opus 5.6 and Sonnet 5.6"
slug: "claude-defaults-move-to-opus-5-6-and"
summary: "New projects and default runs use Anthropic's newest Opus and Sonnet models at the same price as before. Models people chose themselves stay as they are."
intent: "Anthropic released claude-opus-5-6 and claude-sonnet-5-6. Fable 5.2 and Haiku 5.5 are already current. Prices, cache rates and the 1M context window match the 5.5 models. Decided by the user on 2026-12-30: the heavy tier, review default and opus alias move to Opus 5.6 even though it needs 30-day data retention (zero-retention organizations are told to pin claude-opus-5-5); API requests send high effort for Opus 5.6 only, and Sonnet 5.6 follows its API default of medium."
acceptanceCriteria:
  - "Default Claude models resolve to claude-sonnet-5-6 (standard) and claude-opus-5-6 (heavy, review, opus alias)"
  - "The 5.5 models stay selectable, priced and accepted as pins"
amends: [{"target":"405c9fcf-2258-472f-8eb7-30d5b7ae0b8a","delta":"modified","summary":"Claude tier, review, alias, catalog and effort criteria name Opus 5.6 and Sonnet 5.6; stale Haiku 4.5 and Fable 5.1 defaults corrected","criteria":{"replace":[{"id":"c8","text":"The tier registry shall map claude standard to claude-sonnet-5-6, claude heavy to claude-opus-5-6 and claude light to claude-haiku-5-5, and the default Claude model shall be claude-sonnet-5-6."},{"id":"c9","text":"The Claude review model shall be claude-opus-5-6."},{"id":"c10","text":"The model registry shall give claude-opus-5-6, claude-sonnet-5-6 and claude-fable-5-2 a 1,000,000-token context window and literal per-MTok prices. resolveModelPricing shall report each of them as known, including ids that carry a -YYYYMMDD snapshot suffix."},{"id":"c11","text":"The model registry shall keep cost and context-window entries for claude-sonnet-5-5, claude-opus-5-5, claude-fable-5-1, claude-sonnet-5, claude-opus-5 and claude-fable-5 so that historical runs on them still price as known."},{"id":"c14","text":"The model resolver shall resolve the family aliases to literal ids: opus to claude-opus-5-6, haiku to claude-haiku-5-5, fable to claude-fable-5-2 and sonnet to claude-sonnet-5-6."},{"id":"c15","text":"The ndx init Claude catalog shall list claude-sonnet-5-6 as the only recommended entry, followed by claude-opus-5-6, claude-sonnet-5-5, claude-opus-5-5, claude-fable-5-2, claude-fable-5-1, claude-haiku-5-5 and claude-haiku-4-5."},{"id":"c19","text":"When no llm.effort rule matches and the resolved model is claude-opus-5-6 or claude-opus-5-5, the Claude API call paths shall send effort 'high'. When no rule matches for any other model, they shall send no output_config."}]},"base":"37fe8adac5d971a45455ac7de9b05f94f0dafbf6fd525c3830377ceb55c9e3ae"}]
priority: "high"
tags:
  - "llm"
  - "models"
---

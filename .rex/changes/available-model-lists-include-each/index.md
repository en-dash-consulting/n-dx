---
id: "7a9d9478-6382-4c9c-9394-8f6e50462b18"
type: "change"
title: "Available model lists include each vendor's current models"
slug: "available-model-lists-include-each"
summary: "The model pickers in ndx init and the dashboard offer the models each vendor currently ships, with their prices, so a user can choose a current model without typing its id by hand."
intent: "Add the current model ids to the available lists for Claude, Codex and Google, with context windows, prices and effort support. Defaults, tier models and aliases stay as they are.\n\nClaude: claude-fable-5-2, claude-haiku-5-5; correct claude-sonnet-5-5 cache read to $0.10.\nCodex: gpt-6.2-sol, gpt-6.2-astra (new metadata, verified 2026-12-03), gpt-6.1-terra offered in the built-in list.\nGoogle: gemini-4-carbon, gemini-4-neon, gemini-4-hydrogen, gemini-3.8-flash, gemini-3.6-flash.\n\nSources: packages/llm-client/src/config.ts, openai-model-metadata.ts, codex-effort.ts, claude-effort.ts, packages/core/llm-model-catalog.js, packages/web/src/server/routes-llm.ts."
acceptanceCriteria:
  - "ndx init's model picker lists the new Claude, Codex and Google ids"
  - "The dashboard model catalog lists the new ids for each vendor"
  - "Each new id has a price and a context window in the shared tables"
  - "claude-fable-5-2 and claude-haiku-5-5 accept a configured effort"
  - "Default, tier and review models are unchanged"
touches:
  - "88b055ba-6307-4785-ba00-3ebf8e8945ee"
priority: "medium"
source: "ndx-capture"
---

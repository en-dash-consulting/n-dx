---
id: "f1385cc9-775b-4083-9363-813dd2831620"
type: "task"
title: "Add Opus 5.6 and Sonnet 5.6 and move the Claude defaults to them"
slug: "add-opus-5-6-and-sonnet-5-6-and-move"
shortTitle: "Add Opus 5.6 and Sonnet 5.6, move Claude defaults"
summary: "Adds the two new Claude models with correct prices and makes them the defaults, while keeping the previous versions available."
description: "Verified 2026-12-30 against platform.claude.com/docs/en/models/overview.\n\nPer MTok (input / output / cache write / cache read), 1M context:\n- claude-opus-5-6: 4.00 / 20.00 / 5.00 / 0.20\n- claude-sonnet-5-6: 2.00 / 10.00 / 2.50 / 0.10\n\npackages/llm-client/src:\n- config.ts: DEFAULT_CLAUDE_MODEL and NEWEST_MODELS to claude-sonnet-5-6; TIER_MODELS.claude.heavy and the opus alias to claude-opus-5-6; add both to MODEL_CONTEXT_WINDOWS and MODEL_COSTS; keep every existing row; update the REVIEW_MODELS rationale comment.\n- model-pricing.ts: FALLBACK_PRICING_MODEL to claude-sonnet-5-6.\n- claude-effort.ts: add both to EFFORT_CAPABLE_CLAUDE_MODELS; add claude-opus-5-6: high to CLAUDE_DEFAULT_EFFORT and keep the 5.5 row. Do NOT add Sonnet 5.6: the user chose its API default (medium). Say so in the comment.\n\npackages/core: llm-model-catalog.js (Sonnet 5.6 recommended, then Opus 5.6, Sonnet 5.5, Opus 5.5, then the existing Fable and Haiku rows); config.js fallback default and help text; help.js examples. Current-default examples in packages/hench/src and packages/rex/src/cli/help.ts too.\n\nRepo pins: the three claude-opus-5-5 values in .n-dx.json, and the init model in .github/workflows/standalone-exe.yml.\n\nDocs: docs/guide/configuration.md, getting-started.md, commands.md, docs/packages/{hench,llm-client,rex}.md. State that Opus 5.6 needs 30-day data retention and that zero-data-retention organizations should pin claude-opus-5-5 for llm.tiers.claude.heavy and llm.reviewModel (check the exact keys in config.js). State the effort defaults. Leave docs/releases, docs/archive, docs/analysis, docs/process, CHANGELOGs, recorded walkthrough output and saved run settings in .rex alone: they are history.\n\nTests: change only assertions that mean \"the current default\"; leave 5.5 fixtures that are arbitrary or historical ids. Add coverage for both new models' price, context window and effort. Where practical, change the tests first and see them fail.\n\nChangeset: read .claude/skills/ndx-release-notes/SKILL.md first; patch bumps, scoped names, only packages whose shipped files changed. Mention that configured models are unchanged, the retention requirement and the Sonnet API effort change.\n\nNo request-shape changes are needed: the API paths send no forced tool_choice, thinking config, sampling parameters or output schema, and pruning already strips thinking blocks."
acceptanceCriteria:
  - "DEFAULT_CLAUDE_MODEL, NEWEST_MODELS.claude, the standard tier and the sonnet alias are claude-sonnet-5-6"
  - "The heavy tier, review default and opus alias are claude-opus-5-6"
  - "Both new ids have a 1M context window, the listed prices and effort support; every earlier Claude row remains"
  - "With no llm.effort rule, API calls send high for claude-opus-5-6 and claude-opus-5-5 and nothing for claude-sonnet-5-6"
  - "ndx init lists both 5.6 models with Sonnet 5.6 the only recommended Claude entry, and still accepts the 5.5 ids without a warning"
  - ".n-dx.json pins claude-opus-5-6"
  - "The guide and a patch changeset state the Opus 5.6 data retention requirement and how to pin claude-opus-5-5"
  - "tests/e2e/catalog-runtime-contract.test.js, tests/e2e/cli-dev.test.js and tests/integration/scheduler-startup.test.js pass"
priority: "high"
tags:
  - "llm"
  - "models"
---

---
id: "390f3e0a-65dc-4cfb-a7f1-d12442fce182"
type: "task"
title: "Remove v1 support from docs and the generated assistant instruction files"
slug: "remove-v1-support-from-docs-and-the"
shortTitle: "Remove v1 support from docs and generated assistant files"
summary: "Updates the project's documentation and the AI-assistant guidance it generates, so nothing tells people or agents the old PRD format still works."
description: "Stage 3, last.\n\n- `packages/core/assistant-assets/project-guidance.md` (the source of CLAUDE.md and AGENTS.md): the Key Files rows for `.rex/prd_tree/`, `.rex/prd.md` and `.rex/prd.json` become \"migration source for `ndx migrate`\"; the PRD invariant's \"On v1 the writable backend remains prd_tree/\" goes; the Rex MCP tools list `add_item` (v1 `level`) and `get_item` wording follow public-surface.md.\n- Then re-run `ndx init --no-commit .` and keep `agents-md-size-budget` and `instruction-alignment` passing.\n- docs/architecture: `prd-v1-folder-tree-schema.md` becomes a migration reference (or is folded into the migration doc). prd-folder-tree-schema.md and prd-write-concurrency.md drop their v1 sections. README command reference and the per-package AGENTS.md lose v1 mentions.\n- Check docs.n-dx.dev sources if they live in this repository."
acceptanceCriteria:
  - "No doc or instruction file describes v1 as a supported layout; v1 appears only as a migration source for `ndx migrate`"
  - "CLAUDE.md and AGENTS.md are regenerated from project-guidance.md, not hand-edited"
  - "instruction-alignment and agents-md-size-budget tests pass"
priority: "medium"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "v1-removal"
  - "docs"
blockedBy:
  - "73ebc410-510b-433f-a333-9dd9b84e5eed"
  - "617bd5e3-bca8-4600-a7e5-a2c180259e04"
  - "e66cf08b-d060-48af-9f94-452dc18c0a43"
---

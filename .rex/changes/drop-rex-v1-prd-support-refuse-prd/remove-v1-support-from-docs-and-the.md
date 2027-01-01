---
id: "390f3e0a-65dc-4cfb-a7f1-d12442fce182"
type: "task"
title: "Remove v1 support from docs and the generated assistant instruction files"
slug: "remove-v1-support-from-docs-and-the"
shortTitle: "Remove v1 support from docs and generated assistant files"
summary: "Updates the project's documentation and the AI-assistant guidance it generates, so nothing tells people or agents the old PRD format still works."
description: "Stage 3, last.\n\n- **`packages/core/assistant-assets/project-guidance.md`**, the source of CLAUDE.md and AGENTS.md:\n  - The Key Files rows for `.rex/prd_tree/`, `.rex/prd.md` and `.rex/prd.json` become \"migration source for `ndx migrate`\".\n  - The PRD invariant's \"On v1 the writable backend remains prd_tree/\" goes.\n  - The Rex MCP tools list's `add_item` (v1 `level`) and `get_item` wording follow public-surface.md.\n- **Skill sources that `ndx init` installs into user projects:**\n  - `packages/core/assistant-assets/skills/*.md`. ndx-capture, ndx-plan, ndx-reshape, ndx-work, ndx-adversarial-review and ndx-config carry \"v1 tree\" instructions such as passing `level` or creating epics.\n  - `assistant-assets/SKILLS.md` and `assistant-assets/ndx.gitignore`, which still present prd_tree/ as the PRD's storage.\n  - Drop the v1 instructions, then regenerate the repository's `.claude/skills` and `.agents/skills` copies in the same task.\n- **Regenerate.** Re-run `ndx init --no-commit .` and keep `agents-md-size-budget` and `instruction-alignment` passing.\n- **docs/architecture:**\n  - `prd-v1-folder-tree-schema.md` becomes a migration reference, or is folded into the migration doc.\n  - prd-folder-tree-schema.md and prd-write-concurrency.md drop their v1 sections.\n  - The README command reference and the per-package AGENTS.md lose their v1 mentions.\n- **docs/guide:** the onboarding and spec-driven guides describe the v2 flow only (capability 32799258 c9, c17 and c18). `ndx add --file` creates a change to place, `ndx plan --file` is the path with proposals to review, and `ndx plan --accept` creates changes.\n- Check the docs.n-dx.dev sources if they live in this repository."
acceptanceCriteria:
  - "No doc, instruction file, skill source, SKILLS.md or ndx.gitignore describes v1 as a supported layout; v1 appears only as a migration source for `ndx migrate`"
  - "CLAUDE.md, AGENTS.md and the .claude/skills and .agents/skills copies are regenerated from their sources, not hand-edited"
  - "instruction-alignment, agents-md-size-budget and any skill-drift tests pass"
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

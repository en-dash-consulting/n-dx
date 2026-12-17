---
id: "91548ed8-4bc3-4924-a60d-a5f26db40b32"
type: "task"
title: "Support narrative export and --item scoping on v2 trees in rex export"
slug: "support-narrative-export-and-item"
shortTitle: "Export narrative and item scoping for v2 trees"
summary: "The stakeholder-readable PRD write-up and partial exports only work on the old format today; this makes them work on the current one so they survive the old format's removal."
description: "Stage 1. `packages/rex/src/cli/commands/export.ts` (about line 305) refuses `--format=narrative` and `--item` on a v2 tree (\"is not supported on a v2 tree yet\"). CLAUDE.md and the schema doc (docs/architecture/prd-folder-tree-schema.md:191, \"currently available for v1 only\") document narrative export as a feature. Once v1 is refused, both would be dead.\n\n- **Narrative:** render a v2 tree as prose. Product areas with their capabilities and constraints, then open changes with their tasks, following `core/prd-narrative.ts`'s tone. It stays one-way and lossy. Do not add a parser.\n- **`--item`:** scope a v2 bundle to a change (or a task and its change) with the product nodes it amends or touches, so `rex import-bundle` round-trips it.\n\nIf the user prefers to retire narrative and `--item` instead, replace this task with a removal and a release-note entry. Record that decision on the change before starting."
acceptanceCriteria:
  - "`rex export --format=narrative --out=<path>` on a v2 tree writes prose covering product areas and open changes, and refuses an output path inside the rex directory as today"
  - "`rex export --item=<change id>` on a v2 tree writes a bundle that `rex import-bundle` accepts and that carries the change, its tasks and the product nodes it references"
  - "Tests cover both on the v2 fixture; the 'not supported on a v2 tree yet' refusal is gone"
  - "The schema doc no longer says narrative is v1-only; a patch changeset for @n-dx/rex"
priority: "medium"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "v1-removal"
  - "rex"
---

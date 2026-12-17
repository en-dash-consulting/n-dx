---
id: "73ebc410-510b-433f-a333-9dd9b84e5eed"
type: "task"
title: "Delete the rex v1 backend and v1-only commands, keeping migration readers under migrations/"
slug: "delete-the-rex-v1-backend-and-v1-only"
shortTitle: "Delete rex v1 backend and v1-only commands; keep migration readers"
summary: "Removes the PRD tool's old-format storage code and commands, now unreachable, while keeping exactly what ndx migrate needs to read old projects."
description: "Stage 3. Nothing user-visible changes beyond stage 2.\n\n- **Store.** `ChangeLayerStore` delegates config, log and workflow to the v1 `FileStore` (`base`). Extract those into a layout-neutral store, then delete FileStore's document read and write paths, `resolveV1Store`, `V1StoreOnV2TreeError`, the folder-tree store, serializer and index generator, the branch-scoped `prd_*.json` aggregation (prd-discovery), `ensure-legacy-prd-migrated` and `targeted-update`'s v1 path. Check each file for v2 callers before deleting it.\n- **Commands.** Remove `rex add epic|feature` (`--level`), `migrate-to-md`, `parse-md`, `migrate-folder-tree-filenames`, `migrate-slugs`, `restore`'s v1 path and their help entries. Every `prdLayout(...) !== \"v2\"` branch in cli/commands and cli/mcp-tools goes. The v1 arms of add_item, get_item, edit_item, move_item and get_prd_status are dead after stage 2.\n- **Keep.** Keep what migrate and import need, moved under `packages/rex/src/migrations/`: the v1 folder-tree parser, `prd-md-migration`, the legacy markdown parser, `migrate-to-folder-tree`, and the v1 bundle reader for `import-bundle`. Also keep `schema/v1.ts` types and `LEVEL_HIERARCHY`, because the internal v2 projection uses them (out of scope).\n- **Public helpers.** Remove v1-only exports from `packages/rex/src/public.ts` (outside the freeze) and from the hench and web gateways that re-export them (`prdLayout` can stay if v2 callers use it). The gateway export inventories in docs/architecture/gateways.md must match.\n\nDelete the tests listed for deletion in the stage-1 task logs."
acceptanceCriteria:
  - "No rex source outside `src/migrations/` and the bundle importer reads or writes prd_tree/, prd.md or prd.json"
  - "`rex add --level`, migrate-to-md, parse-md, migrate-folder-tree-filenames and migrate-slugs no longer exist; `rex --help` lists none of them"
  - "ChangeLayerStore no longer depends on FileStore for config, log or workflow"
  - "`ndx migrate` still converts v1 fixtures (folder tree, prd.md and prd.json sources) to v2, and import-bundle still accepts v1 bundles into v2"
  - "domain-isolation, architecture-policy, gateway inventory and mcp-tools-list-snapshot tests pass; the rex suite passes"
priority: "medium"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "v1-removal"
  - "rex"
  - "cleanup"
blockedBy:
  - "ed63e266-3588-4cd2-83b1-c6ed30e2af08"
---

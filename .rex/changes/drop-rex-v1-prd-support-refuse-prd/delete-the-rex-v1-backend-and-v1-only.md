---
id: "73ebc410-510b-433f-a333-9dd9b84e5eed"
type: "task"
title: "Delete the rex v1 backend and v1-only commands, keeping migration readers under migrations/"
slug: "delete-the-rex-v1-backend-and-v1-only"
shortTitle: "Delete rex v1 backend and v1-only commands; keep migration readers"
summary: "Removes the PRD tool's old-format storage code and commands, now unreachable, while keeping exactly what ndx migrate needs to read old projects."
description: "Stage 3. Nothing user-visible changes beyond stage 2, except that `rex restore` goes (it is v1-only today; v2 already refuses it and points to git history).\n\n- **Store.** `ChangeLayerStore` delegates config, log and workflow to the v1 `FileStore` (`base`). Extract those into a layout-neutral store, then delete:\n  - FileStore's document read and write paths\n  - `resolveV1Store` and `V1StoreOnV2TreeError`\n  - the folder-tree store\n  - the unused `folder-tree-index-generator`\n  - `ensure-legacy-prd-migrated` and `targeted-update`'s v1 path\n  - the backup snapshots behind `rex restore` (`core/backup-snapshots.ts`, `cli/snapshot-guard.ts`)\n\n  Check each file for v2 callers before deleting it.\n- **Do not delete:** `store/folder-tree-serializer.ts` is shared with the v2 writer (prd-model-writer, apply-amendments, tree-meta). `store/prd-discovery.ts` is used by `migrations/v1-to-v2/apply.ts`; move it under `migrations/` if only migration still uses it.\n- **Commands.** Remove `rex add epic|feature` (`--level`), `migrate-to-md`, `parse-md`, `migrate-folder-tree-filenames`, `migrate-slugs`, `restore` and their help entries. Every `prdLayout(...) !== \"v2\"` branch in cli/commands and cli/mcp-tools goes. The v1 arms of add_item, get_item, edit_item, move_item and get_prd_status are dead after stage 2.\n- **Keep.** Keep what migrate and import need, under `packages/rex/src/migrations/`: the v1 folder-tree parser, `prd-md-migration`, the legacy markdown parser, `migrate-to-folder-tree`, prd-discovery, and the v1 bundle reader for `import-bundle`. Also keep `schema/v1.ts` types and `LEVEL_HIERARCHY`, because the internal v2 projection uses them (out of scope).\n- **Public helpers.** Remove v1-only exports from `packages/rex/src/public.ts` (outside the freeze) and from the hench and web gateways that re-export them (`prdLayout` can stay if v2 callers use it). The gateway export inventories in docs/architecture/gateways.md must match.\n\n**Test deletions (repository rule: tests are not deleted, only tests of behaviour this task removes on purpose).** Expected whole-file deletions, about 18 files and 180 cases:\n- folder-tree-store, folder-tree-index-generator, slug-rule-guard, slug-path-length, slug-conformance-check, migrate-slugs\n- add-with-folder-per-task-migration, folder-per-task-migration, prd-tree-canonical-migration\n- cli-folder-tree, tree-rename-and-fresh-init, next-folder-tree, markdown-only-writes, prd-md-no-write-regression\n- backup-snapshots, backup-snapshot-copy-retry, ensure-legacy-prd-migrated\n- root tests/e2e/prd-slug-conformance\n\nAlso delete the v1-arm cases inside mixed files listed in the stage-1 task logs, and the v1-destination cases of the bundle tests (a v1 bundle into a v2 tree stays). Keep folder-tree-serializer.test.ts and prd-discovery.test.ts."
acceptanceCriteria:
  - "No rex source outside `src/migrations/`, the bundle importer and the v2-shared folder-tree serializer reads or writes prd_tree/, prd.md or prd.json"
  - "`rex add --level`, migrate-to-md, parse-md, migrate-folder-tree-filenames, migrate-slugs and restore no longer exist; `rex --help` lists none of them"
  - "ChangeLayerStore no longer depends on FileStore for config, log or workflow"
  - "`ndx migrate` still converts v1 fixtures (folder tree, prd.md and prd.json sources) to v2, and import-bundle still accepts v1 bundles into v2"
  - "Every deleted test file or case tests behaviour this task removes on purpose and is named, with that behaviour, in the commit message; no test of kept behaviour is deleted, and required tests (TESTING.md) are untouched"
  - "A `minor` changeset (not patch) for @n-dx/rex lists each removed command, including `rex restore` with 'recover a v2 tree from git history', so it joins the 1.1.0 release note"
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

---
id: "ba56b7e6-d7d6-44fc-ba74-195001b88eeb"
type: "task"
title: "Refuse v1 PRDs at load in rex CLI and MCP with one error naming ndx migrate"
slug: "refuse-v1-prds-at-load-in-rex-cli-and"
shortTitle: "Refuse v1 PRDs at load in rex CLI and MCP"
summary: "Turns the old-format deprecation warning into a clear stop: any PRD command on an old-format project explains that the project must be converted with ndx migrate, instead of half-working."
description: "Stage 2, the user-visible step; it ships in 1.1.0. Add one gate in rex's store layer. `resolveStore` and `loadPrdModel` throw a typed `V1LayoutRefusedError` when the rex directory holds prd_tree/, prd.md or prd.json and no product/. The message, once:\n\n\"This PRD uses the v1 layout (prd_tree/), which n-dx no longer reads. Run 'ndx migrate' to move it to v2.\"\n\n- **CLI:** cli/errors.ts maps the error to that message and a non-zero exit. It replaces `noteLegacyLayout` and `LEGACY_LAYOUT_NOTICE` (cli/legacy-layout-notice.ts). Exempt only the commands `ndx migrate` spawns (`migrate-to-folder-tree`, `migrate-plan`, `migrate-apply`, `migrate-diff`), plus `merge-driver`, which must not break a git merge (exit 0 and leave the files unmerged-as-is, or document why not). `rex init` on a v1 project refuses with the same message. `INIT_LAYOUT_ENV`/`NDX_INIT_LAYOUT` is deleted: init only ever creates an empty v2 tree.\n- **MCP:** the server still starts. `get_capabilities` answers and reports the refusal (for example `workspace.refused` or a `layout: \"v1-refused\"` field; choose one that adds only optional fields). Every other tool returns the message as an error result.\n\nArgument schemas stay byte-identical: `level` remains declared on `add_item`/`edit_item` and is refused on every tree, with \"items have a type, not a level\". `mcp-tools-list-snapshot.test.ts` must pass unedited, apart from description text if a description named v1 behaviour. v2 results keep `level` (a deprecated projection; see the change intent).\n\nRewrite the legacy-notice tests to assert the refusal; the v1 code itself goes in stage 3.\n\n**Changeset:** `minor` for `@n-dx/rex`. Do not use the repo's patch default: this is the 1.1.0 freeze exception the user decided on 2026-12-17 (see the change intent). The entry:\n- says v1 PRDs are refused and names `ndx migrate`\n- cites the 0.10.0 deprecation\n- says `level` stays in v2 MCP results as a deprecated projection, which withdraws the 0.10.0 promise to remove it\n\nFollow .claude/skills/ndx-release-notes/SKILL.md."
acceptanceCriteria:
  - "On a project with prd_tree/ (or prd.md / prd.json) and no product/, every rex CLI command except the migration steps and merge-driver exits non-zero with the one message naming `ndx migrate` and writes nothing"
  - "On such a project the rex MCP server starts, get_capabilities reports the refusal, and every other tool returns the message as an error"
  - "`ndx migrate` still converts a v1 fixture to v2 end to end, and `rex import-bundle` of a v1 bundle into a v2 tree still works"
  - "NDX_INIT_LAYOUT / INIT_LAYOUT_ENV no longer exist; rex init never creates prd_tree/"
  - "mcp-tools-list-snapshot.test.ts input schemas are unchanged"
  - "The legacy-notice tests (rex cli-legacy-layout-notice) are rewritten to assert the refusal, not deleted; new refusal tests cover the CLI (one case per command group plus the merge-driver and migration-step exemptions), the MCP server and init; any other test removed here tests v1 CLI or MCP behaviour removed on purpose and is named in the commit message"
  - "A `minor` changeset (not patch) for @n-dx/rex says v1 PRDs are refused, names `ndx migrate`, cites the 0.10.0 deprecation, and says `level` stays in v2 MCP results as a deprecated projection"
priority: "high"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "v1-removal"
  - "rex"
  - "breaking"
blockedBy:
  - "0fbdb0a6-5d19-42a6-a126-16e70a4f570b"
  - "6f000f83-20b3-4abd-b9b2-91e81b331b4b"
  - "91548ed8-4bc3-4924-a60d-a5f26db40b32"
---

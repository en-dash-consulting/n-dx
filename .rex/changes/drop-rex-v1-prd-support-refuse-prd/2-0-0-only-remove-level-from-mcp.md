---
id: "684ceefd-7d36-4f77-b641-a230d722ec4c"
type: "task"
title: "Remove level from MCP argument schemas and v2 result payloads (cancelled: level stays as a deprecated projection)"
slug: "2-0-0-only-remove-level-from-mcp"
shortTitle: "Drop level from MCP payloads (cancelled)"
summary: "Cancelled: the AI-tool interface keeps an old field for compatibility with current users, rather than removing it in a major release that is not planned."
description: "**Cancelled 2026-12-17.** The user chose to ship the v1 removal as minor 1.1.0, not 2.0.0, so no major is coming that this could wait on. Folding it into 1.1.0 is not justified by the reasoning behind that exception: the exception rests on v1 having no users, but `level` in v2 results is read by v2 clients, who do exist. Removing it would break them under the freeze.\n\nOutcome: `level` stays declared, and always refused, in the `add_item`/`edit_item` argument schemas. It stays in v2 results as a deprecated projection of `type`, which is authoritative. public-surface.md records this (task ed63e266), and the 1.1.0 release note withdraws the 0.10.0 promise to remove it (task ba56b7e6). Reopen as a new change if a 2.0.0 is ever scheduled.\n\nOriginal scope, for reference:\n- **Argument schemas:** `add_item.level` and `edit_item.level`.\n- **v2 results:** `level` in `get_next_task` parentChain (get-next-task.ts:37 and :72), in `move_item`'s result (move-item.ts:53), and in `update_task_status`'s `autoCompleted` entries.\n- **Snapshot:** the `mcp-tools-list-snapshot.test.ts` update that would go with them."
acceptanceCriteria:
  - "No rex MCP tool declares a `level` argument, and no v2 MCP result contains `level`"
  - "mcp-tools-list-snapshot.test.ts is updated in the same commit, and public-surface.md records the removal"
  - "A major changeset for @n-dx/rex (and core, versioned together) names every removed field"
priority: "low"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "v1-removal"
  - "rex"
  - "mcp"
blockedBy:
  - "73ebc410-510b-433f-a333-9dd9b84e5eed"
---

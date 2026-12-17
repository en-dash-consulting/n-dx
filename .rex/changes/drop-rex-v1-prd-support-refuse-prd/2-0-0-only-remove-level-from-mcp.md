---
id: "684ceefd-7d36-4f77-b641-a230d722ec4c"
type: "task"
title: "(2.0.0 only) Remove level from MCP argument schemas and v2 result payloads"
slug: "2-0-0-only-remove-level-from-mcp"
shortTitle: "Drop level from MCP schemas and v2 payloads (2.0.0)"
summary: "The last trace of the old format is a field in the AI-tool interface that is frozen until the next major version; this removes it, but only once a 2.0.0 release is scheduled."
description: "Deferred. Do not start until the user schedules a 2.0.0 release. The MCP surface is frozen at 1.0.0 (docs/architecture/public-surface.md), so each removal below is a breaking change.\n\n- **Argument schemas:** `add_item.level` and `edit_item.level`. After stage 2 both are declared and always refused.\n- **v2 results:** `level` in `get_next_task` parentChain (get-next-task.ts:37 and :72), in `move_item`'s result (move-item.ts:53), in `update_task_status`'s `autoCompleted` entries, and anywhere else `level` appears in an MCP JSON payload on a v2 tree. `type` is authoritative.\n- **Snapshot:** update `mcp-tools-list-snapshot.test.ts` and the get_item description (\"kept for compatibility until v1 is refused\").\n\nThe 0.10.0 changelog promised this for \"the release that refuses v1\". The 1.0.0 freeze supersedes that promise, so the 2.0.0 release note must say so."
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
  - "needs-major"
blockedBy:
  - "73ebc410-510b-433f-a333-9dd9b84e5eed"
---

---
id: "79595df8-b15d-4de9-8306-1f4b2836c917"
type: "change"
title: "Enforce worktree MCP isolation and role permissions for Hench sessions"
slug: "enforce-worktree-mcp-isolation-and"
shortTitle: "Worktree MCP permissions"
summary: "An assistant needs the right project data to do its job. Give each worker and reviewer access only to the project and actions assigned to them."
intent: "Hench binds each managed launch to one verified workspace and grants only the MCP operations its role requires. Codex owns the inventory and narrow unattended read support. Claude owns server enforcement and the review workflow. Both review the handoff. Implement one task per ndx work invocation and one draft per task. #1107 consumes this contract and owns the single live proof. This change can start without waiting for #1107. Preserve trust, credentials, managed controls and the existing CLI login."
acceptanceCriteria:
  - "Use the same role and operation rules for Codex and Claude. Distinguish pure lookup, preview, execution and mutation. Deny unknown authority and fail required calls promptly with redacted evidence distinguishing unavailable tool, wrong project, approval required and permission denied."
  - "Prevent access to sibling project data, including MCP resources. Shared Git task claims coordinate worktrees by design. Verify the holder and assigned checkout, and prevent releasing another worktree’s claim."
  - "Executor and self-review may call update_task_status and append_log only for the assigned task. Keep the existing completion hold until Hench accepts the run. Both may use add_item and place_change in the assigned project. Hench owns claims and review-finding persistence. Independent reviewers have no writes."
  - "State the limit of these guarantees. MCP authorization governs calls to these servers. Filesystem, shell, server process confinement and native credentials require separate controls. Scripted tests do not establish live parity."
  - "Treat executor and self-review as the same authority when effective rights, assigned task, canonical checkout and server identities match. Compare effective permissions instead of role labels. Revalidate continuation and require a fresh binding or refusal on changes. Independent review always starts fresh. Honor configured mandatory freshness."
  - "Managed sessions use verified stdio only. Refuse managed HTTP before connection or dispatch, including resources and fallback paths. Leave unmanaged HTTP behavior unchanged."
touches:
  - "1bb0333a-d834-4e68-81d6-d728c2f8fcef"
  - "7e14ce05-95ad-4fa4-adc9-73d0c6742566"
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "mcp"
source: "ndx-capture"
---

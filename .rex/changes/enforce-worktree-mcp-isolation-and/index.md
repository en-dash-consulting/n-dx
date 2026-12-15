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
  - "An independent reviewer produces only a report. Self-review may repair as the executor. Hench owns claims, lifecycle updates, logs and finding persistence. Tests cover interactive and unattended runs without duplicate captures."
  - "State the limit of these guarantees. MCP authorization governs calls to these servers. Filesystem, shell, server process confinement and native credentials require separate controls. Scripted tests do not establish live parity."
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

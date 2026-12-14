---
id: "f5b938b9-2dd2-4196-8295-d2753b50bd85"
type: "task"
title: "Apply scoped MCP permissions to fresh, resumed and forked Hench children"
slug: "apply-scoped-mcp-permissions-to-fresh"
shortTitle: "Enforce the assigned project and role"
summary: "Keep access limited when an assistant starts, resumes work or hands it to an independent reviewer."
description: "Consume the canonical worktree launch contract from #1107. Implement the minimal supported permissions per adapter, keeping the shared rules independent of vendor flag spelling. Where binding and permissions cannot both be enforced, refuse that operation with a useful diagnostic."
acceptanceCriteria:
  - "Test two worktrees with distinct data and task sentinels, mismatched roots, aliases, symlinks, changed endpoints and an ambient server of the same name. A wrong root cannot read or write. Neither project can affect its sibling."
  - "Exercise fresh, resumed, forked and fallback sessions. Refuse stale sessions when role, checkout or authority changes. Verify claims, status, writes and logs reach only the intended store through their declared owner."
  - "Required approved reads work unattended where supported. Denied calls do not auto-approve, hang, switch projects, leak tokens or invoke an alternate unrestricted command."
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "mcp"
source: "ndx-capture"
blockedBy:
  - "4dd8c664-c160-4616-a4e0-75200a486fe0"
---

---
id: "79595df8-b15d-4de9-8306-1f4b2836c917"
type: "change"
title: "Enforce worktree MCP isolation and role permissions for Hench sessions"
slug: "enforce-worktree-mcp-isolation-and"
shortTitle: "Worktree MCP permissions"
summary: "An assistant needs the right project data to do its job. Give each worker and reviewer access only to the project and actions assigned to them."
intent: "Supplement #1104 and #1107. PR 1 owns the canonical worktree binding and launch identity for Codex. Reuse its interface rather than creating a second resolver. In a noninteractive Codex run an MCP read required approval while approval policy was never. A connected server alone did not establish a usable read. Treat authority as a Hench contract shared across vendor adapters and verify actual adapter differences. Preserve existing Rex workspace refusal and server access classifications. Do not extend this to arbitrary external servers, Git write access or automatic trust. One implementation draft per ordered task through ndx work."
acceptanceCriteria:
  - "An executor and independent reviewer can read allowed Rex and Sourcevision data only in the assigned worktree. Every mutation has an explicit owner and scope. No blanket approvals, host-level config edits or fallback to the startup project."
  - "Distinguish an unavailable tool, wrong root, required approval and denied operation using redacted evidence. An unattended run cannot wait for a prompt or silently continue without a required tool."
  - "Scripted coverage spans both adapters. Verify the installed Codex executor and fresh reviewer separately before reporting live parity, with blocked or unsupported paths recorded explicitly."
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

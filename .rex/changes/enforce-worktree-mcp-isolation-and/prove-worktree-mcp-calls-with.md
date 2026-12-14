---
id: "c4c1b3ff-329a-4643-83cb-7c3e34c5cf0a"
type: "task"
title: "Prove worktree MCP calls with installed clients and an independent reviewer"
slug: "prove-worktree-mcp-calls-with"
shortTitle: "Verify live project access"
summary: "Demonstrate that workers can use the assigned project and reviewers cannot change it. Show any remaining access problems separately."
description: "Execute disposable two-worktree probes through ndx work after the binding and permission changes. Record transport, versions, role, redacted checkout identity, method, response class and independent store observations. Keep raw sessions and credentials private."
acceptanceCriteria:
  - "Show actual task and analysis reads for each role, one approved executor workflow, and rejected reviewer and sibling writes. Inspect both stores before and after. Use fixtures for denied operations without touching real user data."
  - "Run installed Codex with a distinct fresh reviewer, and compare Claude on the supported path. Report unavailable clients or policy denials per vendor. Scripted passes cannot meet live proof."
  - "Document supported combinations, scoped tests, startup checks and the mandatory validation outcome. Reconcile evidence with #1107 before declaring its handoff complete."
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "mcp"
source: "ndx-capture"
blockedBy:
  - "f5b938b9-2dd2-4196-8295-d2753b50bd85"
---

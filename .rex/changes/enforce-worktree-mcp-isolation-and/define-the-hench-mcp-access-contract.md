---
id: "4dd8c664-c160-4616-a4e0-75200a486fe0"
type: "task"
title: "Define the Hench MCP access contract for each role and operation"
slug: "define-the-hench-mcp-access-contract"
shortTitle: "Map MCP operations by role"
summary: "Make it clear which project actions each kind of assistant may take and which ones require a person."
description: "Start from the Rex and Sourcevision registries, current access checks and #1107 binding contract. Inventory the real tool list, server identity, argument-dependent previews, workspace refusal paths and the approval controls each vendor supports. Include existing recovery and task ownership behavior."
acceptanceCriteria:
  - "Pin the complete read and mutation inventory in tests. Distinguish a preview from applying it. Unknown tools, arguments or server identities grant no new authority."
  - "Define executor, fresh reviewer and Hench permissions for task claim, status, log, criteria, and analysis changes. A reviewer has no project mutation rights. Check existing client roots and HTTP and stdio routing."
  - "Treat MCP annotations as descriptive hints. Test actual enforcement independently of displayed tool metadata."
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "mcp"
source: "ndx-capture"
---

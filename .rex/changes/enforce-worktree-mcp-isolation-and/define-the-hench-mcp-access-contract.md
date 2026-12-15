---
id: "4dd8c664-c160-4616-a4e0-75200a486fe0"
type: "task"
title: "Define the Hench MCP access contract for each role and operation"
slug: "define-the-hench-mcp-access-contract"
shortTitle: "Map MCP operations by role"
summary: "Make it clear which project actions each kind of assistant may take and which ones require a person."
description: "Codex owns the contract and test inventory. Build on the existing Rex access matrix and Sourcevision registration and root tests. Define shared semantics without importing one domain from the other. Pin the assigned-root and server identity interface for the adapter and #1107. Capture a redacted baseline on the selected CLI before changing behavior."
acceptanceCriteria:
  - "Cover every registered Rex and Sourcevision tool and resource. Check standard input/output and HTTP routes. Test unknown names, arguments, server substitutions and unsupported operations. The test must detect registry drift independently of annotations."
  - "Distinguish preview from apply for merge_items, reorganize and place_change. verify_criteria maps criteria by default. Explicit runTests=true is execution and also requires repository trust. Reconcile registry, assistant manifest, generated instructions and skill guidance from their canonical sources."
  - "Specify who can read, execute, repair and persist for executor, self-review, independent review and Hench. Only unchanged authority may resume. A fresh self-review may still repair. Pin the difference between granted tool names and allowed arguments."
  - "Check selected CLI capability and config precedence with disposable projects and no changes to operator state. Include #998 as precedent and test a conflicting ambient tool approval. Record unverified session paths explicitly."
priority: "high"
run: {"tier":"heavy","models":{"codex":"gpt-6-astra"},"provider":"cli","review":true,"reviewMode":"self","reviewTier":"heavy","reviewModels":{"codex":"gpt-6.2-astra"},"reviewOptional":false,"skipTestGate":false,"contextNotes":"Codex owner. Use the assigned checkout and existing CLI login. Resolve Codex before dispatch. Require a fresh distinct reviewer and keep the test gate enabled. No fallback or changes to global configuration, approvals or trust."}
tags:
  - "hench"
  - "worktrees"
  - "mcp"
source: "ndx-capture"
---

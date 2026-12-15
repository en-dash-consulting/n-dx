---
id: "4dd8c664-c160-4616-a4e0-75200a486fe0"
type: "task"
title: "Define the Hench MCP access contract for each role and operation"
slug: "define-the-hench-mcp-access-contract"
shortTitle: "Map MCP operations by role"
summary: "Make it clear which project actions each kind of assistant may take and which ones require a person."
description: "Codex owns the contract and test inventory. Build on the existing Rex access matrix and Sourcevision registration and root tests. Define shared semantics without importing one domain from the other. Pin the assigned-root and server identity interface for the adapter and #1107. Capture a redacted baseline on the selected CLI before changing behavior."
acceptanceCriteria:
  - "Cover every registered Rex and Sourcevision tool and resource. Test stdio, the unmanaged HTTP baseline and managed HTTP refusal. Check unknown names, undeclared arguments on otherwise valid calls, server substitutions and unsupported operations. Detect registry drift independently of annotations. Classify assign_to_branch explicitly if #1010 lands first."
  - "Distinguish preview from apply for merge_items, reorganize and place_change. verify_criteria maps criteria by default. Explicit runTests=true is execution and also requires repository trust. Reconcile registry, assistant manifest, generated instructions and skill guidance from their canonical sources."
  - "Executor and self-review may call update_task_status and append_log only for the assigned task. Keep the existing completion hold until Hench accepts the run. Both may use add_item and place_change in the assigned project. Hench owns claims and review-finding persistence. Independent reviewers have no writes."
  - "Treat executor and self-review as the same authority when effective rights, assigned task, canonical checkout and server identities match. Compare effective permissions instead of role labels. Revalidate continuation and require a fresh binding or refusal on changes. Independent review always starts fresh. Honor configured mandatory freshness."
  - "Check the selected CLI in a disposable project with conflicting ambient per-tool approval. Include #998 as precedent. Record unverified paths, distinguish config parsing from call evidence, and leave operator settings unchanged. Obtain Claude contract review before task 432c7959 starts."
priority: "high"
run: {"tier":"heavy","models":{"codex":"gpt-6-astra"},"provider":"cli","review":true,"reviewMode":"self","reviewTier":"heavy","reviewModels":{"codex":"gpt-6.2-astra"},"reviewOptional":false,"skipTestGate":false,"contextNotes":"Codex owner. Use the assigned checkout and existing CLI login. Resolve Codex before dispatch. Require a fresh distinct reviewer and keep the test gate enabled. No fallback or changes to global configuration, approvals or trust."}
tags:
  - "hench"
  - "worktrees"
  - "mcp"
source: "ndx-capture"
---

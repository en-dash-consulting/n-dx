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
  - "Distinguish preview from apply for merge_items, reorganize and place_change. Reconcile generated guidance with the canonical sources. Managed verify_criteria permits mapping only. Deny runTests=true even on trusted projects until the MCP server process is confined. Executors can test through their sandboxed shell. Keep unmanaged behavior unchanged."
  - "Executor and self-review may log only for the assigned task and set its status to in_progress, pending, failing, blocked or deferred. Refuse deleted and cancelled. Permit completed only as a recorded hold and fail closed if the hold cannot be recorded. Hench owns claims and review-finding persistence."
  - "Each new review starts fresh, including mandatory-fresh self-review. Never inherit an executor or prior review session. For a missing report allow only one recovery in the same verified review attempt and its own session with unchanged authority and verified CLI support. Keep independent reviewers read-only."
  - "Check the selected CLI in a disposable project with conflicting ambient per-tool approval. Include #998 as precedent. Record unverified paths, distinguish config parsing from call evidence, and leave operator settings unchanged. Obtain Claude contract review before task 432c7959 starts."
  - "Compare effective rights, assigned task, checkout, server identities, policy and confinement. Executor and self-review can have equal authority regardless of role label. A new review still requires a fresh start."
  - "Orientation has no MCP authority, role or task. Allow only a verified fork into a freshly bound task on the same checkout with unchanged confinement. Batch must not resume across task IDs. Start fresh or use a verified orientation fork."
  - "Server identity covers the resolved executable, n-dx installation, canonical project and stable launch environment. Separate role, task and policy handoff in argv or environment and per-launch temporary values from identity. Compare effective authority separately. Reject duplicate server names and malformed bindings."
  - "Deny malformed arguments before any allowance. For executor and self-review reject any add_item run field using the bound role regardless of NDX_AGENT_RUN. Allow placement preview and explicit relation touches with a target only. Deny missing relation on writes, amends, amendment payloads and propose."
  - "Plan shared production policy in @n-dx/llm-client with Hench using its gateway. Keep the test inventory independent. No runtime enforcement in the contract task."
  - "Add a positive case and a refusal case where applicable for every revised rule. Keep 432c7959 blocked until the mandatory gate passes and Claude rechecks this contract."
priority: "high"
run: {"tier":"heavy","models":{"codex":"gpt-6-astra"},"provider":"cli","review":true,"reviewMode":"self","reviewTier":"heavy","reviewModels":{"codex":"gpt-6.2-astra"},"reviewOptional":false,"skipTestGate":false,"contextNotes":"Codex owner. Use the assigned checkout and existing CLI login. Resolve Codex before dispatch. Require a fresh distinct reviewer and keep the test gate enabled. No fallback or changes to global configuration, approvals or trust."}
tags:
  - "hench"
  - "worktrees"
  - "mcp"
source: "ndx-capture"
---

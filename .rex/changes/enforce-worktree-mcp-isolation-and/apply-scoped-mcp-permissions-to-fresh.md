---
id: "f5b938b9-2dd2-4196-8295-d2753b50bd85"
type: "task"
title: "Apply scoped MCP permissions to fresh, resumed and forked Hench children"
slug: "apply-scoped-mcp-permissions-to-fresh"
shortTitle: "Enforce the assigned project and role"
summary: "Keep access limited when an assistant starts, resumes work or hands it to an independent reviewer."
description: "Claude owns enforcement in the managed server launch and request handlers for both vendors. Use the approved contract and the worktree binding from the preceding adapter task. Derive role and canonical project from trusted launch context. A tool argument cannot choose a more powerful role. Preserve ordinary unmanaged MCP behavior."
acceptanceCriteria:
  - "Check strict arguments and the effective operation at the server before dispatch. Test the preview/apply tools and set_file_archetype. Managed verify_criteria permits mapping only. Deny runTests=true even on trusted projects until the MCP server process is confined. Executors can test through their sandboxed shell. Keep unmanaged behavior unchanged."
  - "Managed sessions use verified stdio only. Refuse managed HTTP before connection or dispatch, including resources and fallback paths. Leave unmanaged HTTP behavior unchanged. Reject missing or changed bindings without returning startup data. Cover aliases, symlinks, client root changes, duplicate server names and changed endpoints."
  - "Use distinct sibling PRD and analysis sentinels. Preserve legitimate cross-worktree claim visibility while refusing foreign releases and sibling writes, logs and reads. Check files and store results independently."
  - "Script both vendors across fresh, resumed, forked and retried launches. Each new review starts fresh, including mandatory-fresh self-review. Never inherit an executor or prior review session. For a missing report allow only one recovery in the same verified review attempt and its own session with unchanged authority and verified CLI support. Keep independent reviewers read-only."
  - "Executor and self-review may log only for the assigned task and set its status to in_progress, pending, failing, blocked or deferred. Refuse deleted and cancelled. Permit completed only as a recorded hold and fail closed if the hold cannot be recorded. Hench owns claims and review-finding persistence."
  - "Deny malformed arguments before any allowance. For executor and self-review reject any add_item run field using the bound role regardless of NDX_AGENT_RUN. Allow placement preview and explicit relation touches with a target only. Deny missing relation on writes, amends, amendment payloads and propose."
  - "Compare effective rights, assigned task, checkout, server identities, policy and confinement. Executor and self-review can have equal authority regardless of role label. A new review still requires a fresh start."
  - "Orientation has no MCP authority, role or task. Allow only a verified fork into a freshly bound task on the same checkout with unchanged confinement. Batch must not resume across task IDs. Start fresh or use a verified orientation fork."
  - "Server identity covers the resolved executable, n-dx installation, canonical project and stable launch environment. Separate role, task and policy handoff in argv or environment and per-launch temporary values from identity. Compare effective authority separately. Reject duplicate server names and malformed bindings."
  - "Use the shared @n-dx/llm-client policy in both domains and compare with the independent test inventory."
priority: "high"
run: {"provider":"cli","review":true,"reviewMode":"self","reviewOptional":false,"skipTestGate":false,"contextNotes":"Claude owns this shared implementation. Resolve Claude in a separate assigned checkout. Preserve the configured login, model, trust, required review and test gate. Request independent Codex review before handoff. Do not promote scripted evidence to a live proof."}
tags:
  - "hench"
  - "worktrees"
  - "mcp"
source: "ndx-capture"
blockedBy:
  - "432c7959-495b-4bac-861d-9e8642308c68"
---

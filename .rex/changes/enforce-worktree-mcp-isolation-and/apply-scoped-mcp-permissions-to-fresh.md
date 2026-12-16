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
  - "Script both vendors across fresh, resumed, forked and retried launches. Independent and mandatory-fresh reviews start fresh. Ordinary self-review may resume only the same task’s executor session with matching effective authority and verified CLI support. mandatoryFresh governs review launch only. Allow executor retries. Never start a review from a prior review. For a missing report allow only one recovery in the same verified review attempt and its own session with unchanged authority and verified CLI support. Keep independent reviewers read-only."
  - "Executor and self-review may log only for the assigned task and set its status to in_progress, pending, failing, blocked or deferred. Refuse deleted and cancelled. Permit completed only as a recorded hold and fail closed if the hold cannot be recorded. Hench owns claims and review-finding persistence."
  - "Deny malformed arguments before any allowance. Require a nonempty append_log event and allow only absent or false runTests in managed verify_criteria."
  - "For executor and self-review, allow only title, type, level, parentId, shortTitle, summary, description, priority, prioritized, acceptanceCriteria, tags, source, assignee, blockedBy, touches and discoveredFrom on add_item. Deny every other field including run and amends even if null or empty. Limit type to change, task or subtask."
  - "Resolve the parent before writing. When the assignment is a change, refuse a task or change directly under it, including aliases and the default change type. Capture follow-ups in a separate change with discoveredFrom. Allow place_change preview. Record only explicit touches after verifying the stored change has no amends. Deny implicit relation, amends, proposal and amendment payloads. A change an executor or self-reviewer adds with touches, or places with a touch, skips Inbox triage on purpose and can be selected autonomously, including an amendment-free change a person left in the Inbox."
  - "Compare effective rights, assigned task, checkout, server identities, policy and confinement. Executor and self-review can have equal authority regardless of role label."
  - "Orientation has no MCP authority, role or task. Require the same verified checkout and proof that source confinement is no broader than the executor’s. Fork under the executor’s own freshly verified confinement without inheritance. Allow read-only to workspace-write and deny the reverse. Never resume across batch task IDs."
  - "Bind server identity to the resolved executable, n-dx installation, canonical project directory, ordered argv and only the environment declared by the launcher. Keep a typed placeholder at each verified role, task, policy or temporary slot, preserving its index or key. Reject unknown slot kinds, duplicate server names and malformed bindings. Compare authority separately."
  - "Add write rules and strict argument policy to the shared @n-dx/llm-client module in f5b938b9. Enforce in Rex and Sourcevision before dispatch, with stored-state checks in the write transaction. Compare against the independent inventory. Align step 3 of the default managed workflow with the split refusal."
  - "Launchers refuse managed HTTP before connection. Servers reject unsupported arguments before dispatch. Between 432c7959 and f5b938b9 only pure lookups receive unattended approval and strict server argument checks are still pending."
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

---
id: "f5b938b9-2dd2-4196-8295-d2753b50bd85"
type: "task"
title: "Apply scoped MCP permissions to fresh, resumed and forked Hench children"
slug: "apply-scoped-mcp-permissions-to-fresh"
shortTitle: "Enforce the assigned project and role"
summary: "Keep access limited when an assistant starts, resumes work or hands it to an independent reviewer."
description: "Claude owns enforcement in the managed server launch and request handlers for both vendors. Use the approved contract and the worktree binding from the preceding adapter task. Derive role and canonical project from trusted launch context. A tool argument cannot choose a more powerful role. Preserve ordinary unmanaged MCP behavior."
acceptanceCriteria:
  - "Check the effective operation and validated arguments at the server on every managed call, before dispatch. Restrict execution separately from lookup, keep repository trust checks, deny undeclared mutations and test the three preview/apply tools, verify_criteria and set_file_archetype."
  - "Managed sessions use verified stdio only. Refuse managed HTTP before connection or dispatch, including resources and fallback paths. Leave unmanaged HTTP behavior unchanged. Reject missing or changed bindings without returning startup data. Cover aliases, symlinks, client root changes, duplicate server names and changed endpoints."
  - "Use distinct sibling PRD and analysis sentinels. Preserve legitimate cross-worktree claim visibility while refusing foreign releases and sibling writes, logs and reads. Check files and store results independently."
  - "Script both vendors across fresh, resumed, forked and retried sessions. Treat executor and self-review as the same authority when effective rights, assigned task, canonical checkout and server identities match. Compare effective permissions instead of role labels. Revalidate continuation and require a fresh binding or refusal on changes. Independent review always starts fresh. Honor configured mandatory freshness."
  - "Executor and self-review may call update_task_status and append_log only for the assigned task. Keep the existing completion hold until Hench accepts the run. Both may use add_item and place_change in the assigned project. Hench owns claims and review-finding persistence. Independent reviewers have no writes. Test foreign and missing task IDs, held completion, and allowed placement independently."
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

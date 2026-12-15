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
  - "Enforce binding on tool calls and resource reads over supported transports. Wrong, missing or changed binding must refuse without returning startup data. Test aliases, symlinks, client root changes, duplicate server names and changed endpoints."
  - "Use distinct sibling PRD and analysis sentinels. Preserve legitimate cross-worktree claim visibility while refusing foreign releases and sibling writes, logs and reads. Check files and store results independently."
  - "Script both adapters across fresh, resumed, forked and retried sessions. Unchanged self-review authority may resume. A change of authority, identity or checkout requires revalidation and a safe fresh binding or refusal. Never resume an executor as an independent reviewer."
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

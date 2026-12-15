---
id: "432c7959-495b-4bac-861d-9e8642308c68"
type: "task"
title: "Enable unattended Codex reads for the assigned worktree"
slug: "enable-unattended-codex-reads-for-the"
shortTitle: "Allow scoped Codex project reads"
summary: "Let Codex use the assigned project without waiting for a person to approve every safe lookup."
description: "Codex owns the narrow adapter change. Extract or reuse the assigned-root and launch identity contract from #1107. Work from the current adapter and installed CLI, independently of the old version pin. Use Sidecar #998 (a736bfca2) as precedent for scoped configuration. Its broker has operator cards, so its server-wide approval is unsuitable here. Wait for Claude's contract review of 4dd8c664 and an explicit handoff before dispatch. Managed sessions use verified stdio only. Refuse managed HTTP before connection or dispatch, including resources and fallback paths. Leave unmanaged HTTP behavior unchanged."
acceptanceCriteria:
  - "Use a disposable client and real Rex and Sourcevision servers. With approvals set to never, reproduce a refused unannotated read, then allow only enumerated pure lookups such as get_item and get_overview on the verified assigned root. Check actual returned sentinels."
  - "Pin the server identity and restrict enabled_tools independently of per-tool approvals. Deny unlisted tools even when ambient configuration approves them or annotations describe a write as non-destructive. Exclude execution, mixed tools and all mutations from this initial grant."
  - "Keep unrelated or substituted servers unavailable. Refuse before invoking an unverified endpoint, accepting changed roots or disclosing fallback data. Preserve login, managed policy, shell and sandbox restrictions. No persistent config edits."
  - "Test fresh, retry, resume and fork. Fail a missing required read promptly with a redacted cause. Keep the gate and mandatory review. Independent and mandatory-fresh reviews start fresh. Ordinary self-review may resume only the same task’s executor session with matching effective authority and verified CLI support. mandatoryFresh governs review launch only. Allow executor retries. Never start a review from a prior review. For a missing report allow only one recovery in the same verified review attempt and its own session with unchanged authority and verified CLI support. Keep independent reviewers read-only."
  - "Compare effective rights, assigned task, checkout, server identities, policy and confinement. Executor and self-review can have equal authority regardless of role label."
  - "Orientation has no MCP authority, role or task. Require the same verified checkout and proof that source confinement is no broader than the executor’s. Fork under the executor’s own freshly verified confinement without inheritance. Allow read-only to workspace-write and deny the reverse. Never resume across batch task IDs."
  - "Bind server identity to the resolved executable, n-dx installation, canonical project directory, ordered argv and only the environment declared by the launcher. Keep a typed placeholder at each verified role, task, policy or temporary slot, preserving its index or key. Reject unknown slot kinds, duplicate server names and malformed bindings. Compare authority separately."
  - "Launchers refuse managed HTTP before connection. Servers reject unsupported arguments before dispatch. Between 432c7959 and f5b938b9 only pure lookups receive unattended approval and strict server argument checks are still pending."
  - "Create McpAuthorityV1, server identity and the pure read grant in @n-dx/llm-client. Use the Hench LLM gateway and account for its export budget and architecture tests. Check against the independent inventory. Extract launch logic as needed without depending on #1107."
priority: "high"
run: {"tier":"heavy","models":{"codex":"gpt-6-astra"},"provider":"cli","review":true,"reviewMode":"self","reviewTier":"heavy","reviewModels":{"codex":"gpt-6.2-astra"},"reviewOptional":false,"skipTestGate":false,"contextNotes":"Codex owner. Use the assigned checkout and existing CLI login. Resolve Codex before dispatch. Require a fresh distinct reviewer and keep the test gate enabled. No fallback or changes to global configuration, approvals or trust."}
tags:
  - "hench"
  - "worktrees"
  - "mcp"
  - "codex"
source: "ndx-capture"
blockedBy:
  - "4dd8c664-c160-4616-a4e0-75200a486fe0"
---

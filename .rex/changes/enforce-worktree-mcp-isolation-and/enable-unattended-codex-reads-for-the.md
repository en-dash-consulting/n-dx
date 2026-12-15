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
  - "Treat executor and self-review as the same authority when effective rights, assigned task, canonical checkout and server identities match. Compare effective permissions instead of role labels. Revalidate continuation and require a fresh binding or refusal on changes. Independent review always starts fresh. Honor configured mandatory freshness. Test fresh sessions, retry, resume and fork. A missing required read must fail promptly with a redacted cause. Keep the existing gate and fresh review mandatory."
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

---
id: "25270990-b5b0-413c-9719-6f70e9c3d38f"
type: "task"
title: "Bind executor MCP servers to the assigned canonical worktree"
slug: "bind-executor-mcp-servers-to-the"
description: "The implementation and actual run state belong to #1107. Do not repeat this executor work on the planning branch. Use its verified binding as input to integration after #1189. Preserve the selected CLI and managed controls, reject unknown configurations and prevent ambient servers from widening authority."
acceptanceCriteria:
  - "Trace current production executor paths and add a regression that distinguishes anchor, assigned worktree and a sibling with different PRD task sentinels."
  - "Fresh/resume/fork executor launches explicitly bind Rex and SourceVision to the assigned checkout without using shared real auth/global config or unrelated user MCP servers."
  - "Wrong or missing workspace binding refuses before any PRD write; package gateway/spawn rules remain satisfied."
  - "Every fresh, resumed, forked and transient-retry executor launch revalidates required configuration; missing, unreadable, malformed, unsafe or wrong-workspace binding refuses actionably before spawn with no inherited fallback."
  - "A disposable operator/global registration deliberately points Rex/SourceVision at a different checkout and declares an unrelated server; production-path Codex launches use only the assigned canonical roots and exclude those conflicting registrations."
priority: "high"
run: {"tier":"heavy","models":{"codex":"gpt-6-astra"},"provider":"cli","review":true,"reviewMode":"self","reviewTier":"heavy","reviewModels":{"codex":"gpt-6.2-astra"},"reviewOptional":false,"skipTestGate":false,"contextNotes":"User reconfirmed prior Codex stack settings on 2026-11-24: isolated owner checkout only; Codex CLI executor gpt-6-astra and mandatory fresh distinct gpt-6.2-astra self-review. Preserve auth and explicit pins; no fallback or global config edits. Local vendor selection must be explicit and resolved before work because main pins Claude. Test gate stays enabled; no inherited historical --skip-test-gate invocation. One task per invocation. Read docs/coordination/codex-hardening-stack.md and the launch packet. No subagents or user-owned chat creation authorized. Do not merge. Use supported PRD operations and atomic code/PRD commits, scoped patch changesets and final attribution trailers. Unsupported native policy/account/version evidence remains open; mocks are not real CLI/account/browser evidence."}
tags:
  - "codex-hardening"
  - "approved"
  - "slot-1"
source: "ndx-capture"
blockedBy:
  - "e1f1750a-083b-4e37-83df-ab92e2fd90de"
  - "79595df8-b15d-4de9-8306-1f4b2836c917"
---

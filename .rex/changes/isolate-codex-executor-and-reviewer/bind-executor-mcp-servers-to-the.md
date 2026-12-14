---
id: "25270990-b5b0-413c-9719-6f70e9c3d38f"
type: "task"
title: "Bind executor MCP servers to the assigned canonical worktree"
slug: "bind-executor-mcp-servers-to-the"
description: "Executor implementation reconciled on December 14 with main 3901c045b. See docs/coordination/codex-executor-mcp-binding.md for evidence and the historical blocked checkpoint. User authorized live execution on this Mac only if admitted with all saved settings and guardrails intact. Unknown nonempty browser trust allowlists still refuse. Never drop, normalize or forward that control, modify global configuration or change login to run. Live distinct review, gate evidence and two-worktree proof remain prerequisites to PR 1 handoff."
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
---

---
id: "722f0341-7454-4ac9-bd16-cf97cd090e24"
type: "task"
title: "Carry worktree MCP isolation into distinct reviewer launches"
slug: "carry-worktree-mcp-isolation-into"
description: "December 14 owner update. Same PR 1 task. The prior machine's launch attachment is unavailable. Use docs/coordination/codex-hardening-stack.md, codex-hardening-pr1-startup.md and codex-executor-mcp-binding.md. The user approved this live task on the new Mac if admitted with saved settings unchanged. Assisted preparation wired the canonical MCP configuration through self and pair review before live dispatch. Inspect the complete diff from 51f24949c, especially cli-loop.ts. Finish this reviewer unit by testing and enforcing that a fresh distinct-model Codex self-review cannot silently reuse the executor session identity. Verify the canonical binding survives pair re-review or retry. Add focused regressions and update the evidence document. Run scoped validation including startup. Hench owns subsequent mandatory distinct review and the gate. Do not invent evidence of future review or dispatch follow-up tasks. Keep all pins, fail-closed browser trust policy, login, guards and gate unchanged. No global configuration, account changes, subagents, publication or other work units."
acceptanceCriteria:
  - "A fresh distinct Codex self-review receives the same assigned canonical workspace and permitted MCP set as its executor."
  - "Regression fixtures cover resumed/forked executor history, reviewer launch and retry without borrowing sibling claims, logs or PRD roots."
  - "Missing/unsupported MCP isolation refuses clearly instead of inheriting anchor/global servers; required review cannot be silently skipped."
  - "Pair review with Codex as reviewer receives the assigned canonical Rex/SourceVision binding, including retry and continuation refusal checks; this is MCP routing coverage and does not claim native tool-policy enforcement (PR 2)."
  - "Required fresh distinct gpt-6.2-astra self-review of the gpt-6-astra executor is evidenced by different actual session/report identity; preserve all saved settings and never downgrade mandatory review."
priority: "high"
run: {"tier":"heavy","models":{"codex":"gpt-6-astra"},"provider":"cli","review":true,"reviewMode":"self","reviewTier":"heavy","reviewModels":{"codex":"gpt-6.2-astra"},"reviewOptional":false,"skipTestGate":false,"contextNotes":"User reconfirmed prior Codex stack settings on 2026-11-24: isolated owner checkout only; Codex CLI executor gpt-6-astra and mandatory fresh distinct gpt-6.2-astra self-review. Preserve auth and explicit pins; no fallback or global config edits. Local vendor selection must be explicit and resolved before work because main pins Claude. Test gate stays enabled; no inherited historical --skip-test-gate invocation. One task per invocation. Read docs/coordination/codex-hardening-stack.md and the launch packet. No subagents or user-owned chat creation authorized. Do not merge. Use supported PRD operations and atomic code/PRD commits, scoped patch changesets and final attribution trailers. Unsupported native policy/account/version evidence remains open; mocks are not real CLI/account/browser evidence."}
tags:
  - "codex-hardening"
  - "approved"
  - "slot-1"
source: "ndx-capture"
blockedBy:
  - "25270990-b5b0-413c-9719-6f70e9c3d38f"
---

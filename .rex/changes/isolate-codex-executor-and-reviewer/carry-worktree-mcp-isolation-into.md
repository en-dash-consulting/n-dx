---
id: "722f0341-7454-4ac9-bd16-cf97cd090e24"
type: "task"
title: "Carry worktree MCP isolation into distinct reviewer launches"
slug: "carry-worktree-mcp-isolation-into"
description: "Codex owns strict reviewer launch identity and the #1189 integration on this branch. Run dcd53ca4 recorded distinct executor and reviewer IDs and four repairs, then timed out in the mandatory gate. The task remains unfinished. Review docs/coordination/codex-executor-mcp-binding.md and the current startup contract. Integrate the shared server checks and Hench persistence only after the Claude handoff, retain all guardrails and pins, and verify a fresh review and passing gate on the integrated result."
acceptanceCriteria:
  - "Bind each reviewer to the same canonical checkout as the executor with only its permitted tools. Independent review starts fresh and returns a report. Only authorized self-repair may reuse unchanged executor rights."
  - "Test resumed and forked history, review and retry. Reject foreign claim changes, sibling logs and wrong roots while preserving shared Git claim visibility."
  - "Missing/unsupported MCP isolation refuses clearly instead of inheriting anchor/global servers; required review cannot be silently skipped."
  - "Pair review with Codex as reviewer receives the assigned canonical Rex/SourceVision binding, including retry and continuation refusal checks; this is MCP routing coverage and does not claim native tool-policy enforcement (PR 2)."
  - "Required fresh distinct gpt-6.2-astra self-review of the gpt-6-astra executor is evidenced by different actual session/report identity; preserve all saved settings and never downgrade mandatory review."
  - "Reject missing or reused fresh thread identities before report acceptance or continuation. Persist the verified reviewer session and report. Require a passing mandatory gate."
priority: "high"
run: {"tier":"heavy","models":{"codex":"gpt-6-astra"},"provider":"cli","review":true,"reviewMode":"self","reviewTier":"heavy","reviewModels":{"codex":"gpt-6.2-astra"},"reviewOptional":false,"skipTestGate":false,"contextNotes":"User reconfirmed prior Codex stack settings on 2026-11-24: isolated owner checkout only; Codex CLI executor gpt-6-astra and mandatory fresh distinct gpt-6.2-astra self-review. Preserve auth and explicit pins; no fallback or global config edits. Local vendor selection must be explicit and resolved before work because main pins Claude. Test gate stays enabled; no inherited historical --skip-test-gate invocation. One task per invocation. Read docs/coordination/codex-hardening-stack.md and the launch packet. No subagents or user-owned chat creation authorized. Do not merge. Use supported PRD operations and atomic code/PRD commits, scoped patch changesets and final attribution trailers. Unsupported native policy/account/version evidence remains open; mocks are not real CLI/account/browser evidence."}
tags:
  - "codex-hardening"
  - "approved"
  - "slot-1"
source: "ndx-capture"
blockedBy:
  - "25270990-b5b0-413c-9719-6f70e9c3d38f"
  - "c4c1b3ff-329a-4643-83cb-7c3e34c5cf0a"
  - "79595df8-b15d-4de9-8306-1f4b2836c917"
---

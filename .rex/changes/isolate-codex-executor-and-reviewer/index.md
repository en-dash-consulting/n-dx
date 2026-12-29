---
id: "1db22861-16c4-4361-92a5-692d63fc46c8"
type: "change"
title: "Isolate Codex executor and reviewer MCP by worktree"
slug: "isolate-codex-executor-and-reviewer"
intent: "Codex owns strict launch configuration, canonical endpoint identity, reviewer session identity and the single installed-client proof in #1107. Integrate the reviewed permissions contract from #1189. Its two Codex and two Claude tasks can proceed without this change. Preserve existing login, model and binary pins, managed controls and the test gate. Follow docs/coordination/codex-hardening-pr1-startup.md before dispatch."
acceptanceCriteria:
  - "Bind each launch to the assigned Rex and Sourcevision endpoints and verified role. Refuse unverified or inherited fallback servers on fresh, resumed, forked and retried launches."
  - "Keep sibling PRD and analysis data, writes and log attribution isolated. Shared Git claim visibility is intentional. Prove ownership checks on changes to claims."
  - "Task 5d599339 owns the installed-client evidence for #1189 and #1107. Require startup checks, affected gate, fresh distinct review and independent Claude review of the evidence before policy handoff."
touches:
  - "7e14ce05-95ad-4fa4-adc9-73d0c6742566"
  - "1bb0333a-d834-4e68-81d6-d728c2f8fcef"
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

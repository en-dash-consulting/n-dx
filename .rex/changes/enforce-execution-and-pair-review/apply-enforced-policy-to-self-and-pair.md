---
id: "04dc7d8a-253c-449f-8a9c-70fa5cfbb878"
type: "task"
title: "Apply enforced policy to self and pair reviewers"
slug: "apply-enforced-policy-to-self-and-pair"
description: "Slot 2 owns native reviewer policy after #1107. Verify filesystem, shell, Git, network, process and credential restrictions independently of MCP. Consume #1189 operation rules and #1107 launch identity and evidence. Do not duplicate the server policy, finding persistence or two-worktree MCP campaign. Preserve all user and organization controls."
acceptanceCriteria:
  - "Fresh distinct self-review and cross-vendor pair reviewers receive the intended read/write/network/tool/credential boundary without trusting executor session state."
  - "Reviewer cancellation, retry, unsupported capability and missing required report cannot turn a failed/skipped review into a pass."
  - "Tests and native probes distinguish executor policy from reviewer policy, and preserve operator approvals and selected binary/model/provider pins."
priority: "high"
run: {"tier":"heavy","models":{"codex":"gpt-6-astra"},"provider":"cli","review":true,"reviewMode":"self","reviewTier":"heavy","reviewModels":{"codex":"gpt-6.2-astra"},"reviewOptional":false,"skipTestGate":false,"contextNotes":"User reconfirmed prior Codex stack settings on 2026-11-24: isolated owner checkout only; Codex CLI executor gpt-6-astra and mandatory fresh distinct gpt-6.2-astra self-review. Preserve auth and explicit pins; no fallback or global config edits. Local vendor selection must be explicit and resolved before work because main pins Claude. Test gate stays enabled; no inherited historical --skip-test-gate invocation. One task per invocation. Read docs/coordination/codex-hardening-stack.md and the launch packet. No subagents or user-owned chat creation authorized. Do not merge. Use supported PRD operations and atomic code/PRD commits, scoped patch changesets and final attribution trailers. Unsupported native policy/account/version evidence remains open; mocks are not real CLI/account/browser evidence."}
tags:
  - "codex-hardening"
  - "approved"
  - "slot-2"
source: "ndx-capture"
blockedBy:
  - "946c5cd9-4b76-4901-bd01-6649a70e284a"
---

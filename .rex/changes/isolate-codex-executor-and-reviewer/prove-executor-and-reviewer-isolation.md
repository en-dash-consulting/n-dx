---
id: "5d599339-5a76-42db-a124-5d816c4161b8"
type: "task"
title: "Prove executor and reviewer isolation with two worktrees"
slug: "prove-executor-and-reviewer-isolation"
description: "Codex owns one installed-client proof across #1189 and #1107. Reuse the scripted fixtures from Claude task c4c1b3ff. Require Claude to review the evidence independently before handoff. Deploy no new trust or global configuration and retain separate managed-account coverage in slot 5."
acceptanceCriteria:
  - "A disposable two-worktree fixture drives real selected Codex CLI launches against the production executor/reviewer binding path; record executable path/version and exact base/head."
  - "Capture positive access to the assigned Rex/SourceVision roots and negative access/write/claim/log attempts against sibling sentinels; no real secrets appear in argv/logs/transcripts."
  - "Record scoped tests/builds/typechecks, cli-dev and scheduler-startup, affected gate, fresh distinct review report and stable handoff contract; unavailable native evidence keeps the criterion open."
  - "Hash all PRD intent and state files in two disposable checkouts before and after production-path fresh/resume/fork/retry/self-review/pair-review MCP mutation probes, and report exact comparisons; only assigned PRD files may change."
  - "Prove negative wrong-workspace MCP reads, writes, claims and log attribution under the deliberately conflicting disposable operator registration; separately account for legitimate shared Git claims-registry metadata. Native shell sibling reads are outside this MCP claim and belong to PR 2."
  - "Use installed Codex and Claude with disposable sibling projects and real Rex and Sourcevision. Compare allowed reads, refused operations, resource roots, report-only reviews, self-repair and Hench finding persistence. Record actual tool results, host and versions, role, thread and report identity, redacted denials and logs. Explicitly mark unsupported or missing evidence open."
priority: "high"
run: {"tier":"heavy","models":{"codex":"gpt-6-astra"},"provider":"cli","review":true,"reviewMode":"self","reviewTier":"heavy","reviewModels":{"codex":"gpt-6.2-astra"},"reviewOptional":false,"skipTestGate":false,"contextNotes":"User reconfirmed prior Codex stack settings on 2026-11-24: isolated owner checkout only; Codex CLI executor gpt-6-astra and mandatory fresh distinct gpt-6.2-astra self-review. Preserve auth and explicit pins; no fallback or global config edits. Local vendor selection must be explicit and resolved before work because main pins Claude. Test gate stays enabled; no inherited historical --skip-test-gate invocation. One task per invocation. Read docs/coordination/codex-hardening-stack.md and the launch packet. No subagents or user-owned chat creation authorized. Do not merge. Use supported PRD operations and atomic code/PRD commits, scoped patch changesets and final attribution trailers. Unsupported native policy/account/version evidence remains open; mocks are not real CLI/account/browser evidence."}
tags:
  - "codex-hardening"
  - "approved"
  - "slot-1"
source: "ndx-capture"
blockedBy:
  - "722f0341-7454-4ac9-bd16-cf97cd090e24"
---

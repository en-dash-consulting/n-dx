---
id: "c4c1b3ff-329a-4643-83cb-7c3e34c5cf0a"
type: "task"
title: "Have Hench persist review findings and verify role isolation"
slug: "prove-worktree-mcp-calls-with"
shortTitle: "Let Hench save reviewer findings"
summary: "Reviewers report findings once. The runner saves the right findings and keeps independent reviews separate from repairs."
description: "Claude owns the review handoff and scripted two-worktree fixtures. Keep existing self-review repairs and pair fix rounds. Move direct finding capture and placement from reviewer prompts to Hench through the Rex gateway. Supply reusable fixtures to #1107 task 5d599339 for one live proof after integration."
acceptanceCriteria:
  - "Self-review may repair and test through its own sandboxed shell. Independent reviewers return reports and send repairs to the executor. Each new review starts fresh, including mandatory-fresh self-review. Never inherit an executor or prior review session. For a missing report allow only one recovery in the same verified review attempt and its own session with unchanged authority and verified CLI support. Keep independent reviewers read-only."
  - "Validate the report before any Rex mutation. Hench alone deduplicates, saves and places eligible unattended findings in the assigned store. Preserve severity, provenance and existing IDs. Interactive findings wait for operator approval. Do not capture interim must-fix findings sent back for repair."
  - "Test rechecks, retry after partial placement, interrupted or malformed reports, missing mandatory review, recovery and both PRD layouts. Do not duplicate, lose or falsely mark a finding captured. Keep writes serialized and report a failed save explicitly."
  - "Script both vendors with distinct sibling data, allowed reads, assigned-task status and logging, held completion, project additions without run and explicit touches placement, and denied independent writes. Hand the fixture to #1107 for the single installed-client proof."
  - "Compare effective rights, assigned task, checkout, server identities, policy and confinement. Executor and self-review can have equal authority regardless of role label. A new review still requires a fresh start."
priority: "high"
run: {"provider":"cli","review":true,"reviewMode":"self","reviewOptional":false,"skipTestGate":false,"contextNotes":"Claude owns this shared implementation. Resolve Claude in a separate assigned checkout. Preserve the configured login, model, trust, required review and test gate. Request independent Codex review before handoff. Do not promote scripted evidence to a live proof."}
tags:
  - "hench"
  - "worktrees"
  - "mcp"
source: "ndx-capture"
blockedBy:
  - "f5b938b9-2dd2-4196-8295-d2753b50bd85"
---

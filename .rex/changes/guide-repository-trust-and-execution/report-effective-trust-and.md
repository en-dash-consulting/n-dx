---
id: "330ae925-cacd-4a5c-a1f4-b2410bea0fe9"
type: "task"
title: "Report effective trust and prerequisites without claiming a task"
slug: "report-effective-trust-and"
shortTitle: "Explain readiness before work"
summary: "Explain which settings will apply to the next run and why a requested action might be unavailable."
description: "Build a read-only readiness result on existing ndx work --resolve and trust evaluation. Distinguish baseline, trusted, untrusted and changed repository states, and once change 454333c3 lands, inherited: a registered n-dx worktree with an active repository approval but no credential grants. Resolve the active worktree and planned executor and reviewer under their actual vendor policies. Never initiate login or a write probe during inspection.\n\nReport the restricted test gate's blockers that are knowable before the run (task 61a6b73b): validation would run unconfined (sandbox off, or no backend), or no scoped gate command exists. An unattended run then stops before claiming the task instead of finishing the work and blocking at the gate. An unknown change scope can only be found at the gate and stays there."
acceptanceCriteria:
  - "Report normalized reasons and next actions for repository trust, login or model availability, client project trust, sandbox, worktree and required tool access. Unknown is distinct from confirmed ready. Identify configured versus detected validation and withheld settings."
  - "An inherited checkout is reported as inherited, listing the credential grants it does not receive; it is never shown as accepted."
  - "When the restricted gate would block for a reason knowable before the run (unconfined validation, or no scoped gate command), the report says so and an unattended run stops before claiming the task."
  - "Cover both vendor adapters and ordinary, sibling and linked checkouts with temporary homes. A valid login does not imply a trusted checkout or callable MCP server."
  - "Verify resolve and status leave task claims, config, accounts, trust stores and logs unchanged. Redact credentials, unsafe terminal controls and private values in displayed and structured output."
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "trust"
source: "ndx-capture"
---

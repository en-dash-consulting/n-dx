---
id: "289e177c-cb39-4891-b6a5-45efa6115ec2"
type: "task"
title: "Verify readiness and recovery across unattended and interactive launches"
slug: "verify-readiness-and-recovery-across"
shortTitle: "Recover safely from blocked runs"
summary: "Give people a clear next action when a run cannot start. Show exactly which issue was resolved after they retry."
description: "Present the shared decision in attended CLI and machine-readable preflight results. For noninteractive, desktop and dashboard launches identify where a person must act. Use an existing supported surface for manual steps. Keep vendor-specific login and project approval separate from ndx trust and MCP role permissions."
acceptanceCriteria:
  - "Exercise TTY, non-TTY, --yes, automation, loop, resume and fresh reviewer paths. A restricted but supported run reports its fallback and continues. A hard blocker fails promptly before claim or agent launch, without consuming a retry."
  - "Document safe manual actions including ndx trust status ., ndx trust accept . and ndx trust revoke . where appropriate. Do not prescribe accepting trust as a remedy for unrelated errors. Test recheck, cancellation and partial resolution."
  - "Verify both vendors using scripted fixtures and isolated stores. Record live observations and unavailable paths separately. Run required startup and scoped regression suites and preserve existing explicit test and sandbox policies."
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "trust"
source: "ndx-capture"
blockedBy:
  - "87d455a9-1385-4e49-a750-8691205ce3b5"
---

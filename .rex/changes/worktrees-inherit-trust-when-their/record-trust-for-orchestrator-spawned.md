---
id: "8983611e-2384-4489-8d78-9941a680a57d"
type: "task"
title: "Register spawned worktrees from outside the sandbox and require the registration for inheritance"
slug: "record-trust-for-orchestrator-spawned"
shortTitle: "Register spawned worktrees for trust inheritance"
summary: "When n-dx creates a worktree to run a task, it registers that worktree itself, and only registered worktrees can inherit trust, so agents can never make a worktree trusted on their own."
description: "The agent sandbox has read-write access to the git common directory (`createVendorCliSandbox` adds it for linked worktrees), so an agent can create worktrees and refs. Inheritance therefore requires a registration n-dx writes at spawn time from a process outside the sandbox, never anything read from `.git/worktrees/`.\n\nThe registration is bound to the worktree instance (not just its path) and to the approval it inherits from. Reusing a deleted worktree's path, or recreating a worktree there, must not revive it. A stale registration leaves the checkout restricted. Hench, rex, the dashboard and credential routing all use the same three-state decision, so no surface trusts a checkout another refuses, and none treats an inherited checkout as accepted.\n\nInherited permissions hold across the lane's own edits: the gate must run after the lane changes code. The limits are enforced when each privileged operation starts (launching the vendor CLI, the pair reviewer, the gate, a rerun), not by invalidating trust on every edit.\n\nThe decision table:\n\n| Checkout | Result |\n|---|---|\n| Registered, widening settings match an active approval | Inherited: its grants, except credential grants |\n| Registered, only steering differs | Inherited; the run records the difference |\n| Plain git, identical fingerprint | No inheritance |\n| Stale registration | Restricted |\n| Widening difference, revoked or superseded approval | Restricted, listing what needs review |\n\nDelivery order: ships together with the approval-store and review-queue tasks."
acceptanceCriteria:
  - "A worktree n-dx spawns and registers, whose widening settings match an active approval, starts inherited with no prompt and stays inherited across its own edits"
  - "A worktree created with plain git whose fingerprint matches an approval gets no inherited trust"
  - "Reusing a deleted worktree's path, or recreating a worktree there, does not revive its registration"
  - "A registered lane on code changed after spawn, including the gate script and after a branch switch, never passes repository credential grants to a child; a synthetic-credential test asserts what the child receives"
  - "In a registered lane, changing a repository-owned vendor CLI wrapper without changing its configured path never gives the wrapper synthetic vendor authentication, for the executor or the pair reviewer"
  - "Hench, rex, the dashboard and credential routing reach the same three-state decision for the same checkout, shown by a shared test"
  - "A test confirms the trust store and registrations are not writable from the vendor CLI sandbox or the validation sandbox"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "28a8fa41-d363-4500-92d4-a84695ea128d"
---

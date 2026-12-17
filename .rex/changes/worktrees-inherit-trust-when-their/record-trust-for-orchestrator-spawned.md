---
id: "8983611e-2384-4489-8d78-9941a680a57d"
type: "task"
title: "Record trust for orchestrator-spawned worktrees from outside the sandbox"
slug: "record-trust-for-orchestrator-spawned"
summary: "When n-dx creates a worktree to run a task, it records that worktree's trust itself, so agents can never mark a worktree as trusted on their own."
description: "The agent sandbox has read-write access to the git common directory (`createVendorCliSandbox` adds it for linked worktrees), so an agent can create worktrees and refs. Inherited trust must therefore come from a record n-dx writes at spawn time, from a process outside the sandbox, never from `.git/worktrees/` metadata. The record names the spawning checkout and the fingerprint it was trusted under. The trust store must stay outside every sandbox's write roots, checked by a test."
acceptanceCriteria:
  - "A worktree n-dx spawns from a trusted checkout, on content with an approved widening fingerprint, starts trusted with no prompt"
  - "A worktree created with plain git (for example by an agent) gets no inherited trust from its repository's lineage alone"
  - "A test confirms the trust store directory is not writable from the vendor CLI sandbox or the validation sandbox"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "28a8fa41-d363-4500-92d4-a84695ea128d"
---

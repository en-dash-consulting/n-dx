---
id: "b9050665-a699-4469-95aa-02b3d3eeca63"
type: "task"
title: "Read the assigned worktree's Git state during confined validation"
slug: "read-the-assigned-worktree-s-git-state"
shortTitle: "Read Git state in confined validation"
summary: "Checks that rely on the list of tracked files should work in a linked checkout without letting a test change repository history."
description: "Implementation PR 1. Reproduce the host and sandbox difference with a disposable repository, a linked worktree and a sibling with distinct tracked files. Exercise the same process boundary the mandatory gate uses. Keep this change limited to validation. The ability to stage or commit from a vendor session is a separate decision."
acceptanceCriteria:
  - "Capture a failing test for the external Git directory case. After the fix, git ls-files --error-unmatch for an assigned tracked path and a tracked diff agree with the host in both an ordinary checkout and a linked worktree."
  - "Use the minimum verified read access needed. A forged or redirected Git pointer cannot grant a read of an arbitrary host directory. Unverifiable metadata yields a bounded, actionable failure."
  - "Negative tests protect the sibling working directory, Git index, refs, hooks, config and credentials against unauthorized access or mutation. The gate does not make shared Git metadata writable."
  - "Exercise the real validation sandbox on macOS and the supported Linux backend where available. Record unavailable environments explicitly and keep existing platform fallbacks visible."
priority: "high"
tags:
  - "hench"
  - "validation"
  - "worktrees"
source: "ndx-capture"
---

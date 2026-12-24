---
id: "fb00ab1f-56b5-4134-a7d9-60c6db583168"
type: "task"
title: "Give rex's work-set git calls a timeout so a hung git can't stall selection"
slug: "give-rex-s-work-set-git-calls-a"
shortTitle: "Timeout on rex's work-set git calls"
summary: "Picking the next task reads a few facts from git. If git hangs, for example on a locked repository, the command or the MCP server waits forever; a time limit makes it fall back to the existing safe behaviour instead."
description: "packages/rex/src/store/branch-naming.ts spawns git synchronously at about ten sites (resolveGitBranch, resolveOriginDefaultBranch, refExists, currentWorkSetBranch, workSetForkPoint, readWorkSetBase, recordWorkSetBase, readWorkSetReadopt, recordWorkSetReadopt, readStateFilesAt) with QUIET_GIT options and no timeout. rex next, get_next_task (on the MCP server's event loop), rex branch and ndx work selection all go through them. Each site already catches a failure and falls back (null, empty list, false, or the 'fork point can't be read' path). Add a bounded timeout to these calls (one shared constant, a few seconds; pick a value generous enough for a slow but healthy repository), so a hung git takes the same fallback as a failed one. Keep the existing fallbacks; do not add retries. Test it without a slow test: e.g. a fake git on PATH that sleeps, with the timeout made injectable or small under test, asserting the reader returns its fallback promptly. Don't raise any test timeout."
acceptanceCriteria:
  - "Every git call in branch-naming.ts runs with a bounded timeout from one shared constant"
  - "A git that hangs makes each reader return its existing fallback instead of blocking"
  - "A test covers a hanging git and finishes quickly, with no raised test timeout"
  - "Existing work-set, branch-naming and next tests pass unchanged"
priority: "medium"
run: {"models":{"claude":"claude-opus-5-5"}}
tags:
  - "rex"
  - "work-sets"
---

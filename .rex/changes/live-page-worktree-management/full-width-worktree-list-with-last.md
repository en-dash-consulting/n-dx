---
id: "ee51a4c0-8e8f-4b36-a8b2-7d9c6bb5220b"
type: "task"
title: "Full-width worktree list with last activity and single/bulk delete"
slug: "full-width-worktree-list-with-last"
summary: "Shows every worktree in a full-width list with the time work last happened in it, and lets the user delete one or several at once after a single warning that deletion is permanent."
acceptanceCriteria:
  - "The Live worktree section spans the full page width and lists every worktree of the repository"
  - "Each row shows when work was last done in that worktree"
  - "Each row has a Delete action; rows can also be multi-selected for bulk delete"
  - "Single and bulk delete show exactly one confirmation that states the worktree(s) will be permanently deleted"
  - "The main checkout cannot be deleted and a worktree with a running task is refused with a reason"
  - "Delete goes through a server route; failures are reported per worktree"
priority: "medium"
tags:
  - "design-review"
  - "web"
  - "live-page"
source: "ndx-capture"
---

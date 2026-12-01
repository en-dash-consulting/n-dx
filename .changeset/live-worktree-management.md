---
"@n-dx/web": patch
---

The dashboard's `Live` page lists every worktree full width, shows when work last happened in each, and deletes one or several after a single permanent-delete confirmation.

Last activity is the later of the worktree's newest hench run activity and the last write to its HEAD reflog (a commit, checkout, reset or rebase there); the row says which. Deleting runs `git worktree remove --force` through the new `POST /api/worktrees/remove`, so uncommitted and untracked files in that worktree are lost, while its branch and commits are kept. The main checkout, the worktree the dashboard is serving, a worktree with a running task and one with a running n-dx server are refused with a reason; a locked worktree is left alone and git's reason is shown on its row. The small "By worktree" box in the side column is gone.

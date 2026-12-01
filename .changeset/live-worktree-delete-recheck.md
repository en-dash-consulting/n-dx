---
"@n-dx/web": patch
---

Deleting several worktrees from the dashboard's `Live` page now re-reads each worktree's state just before its own delete, so one where a task or server started while an earlier delete was running is refused.

Before, the whole batch was judged against one read taken at the start. While a worktree is being deleted, `POST /api/hench/execute` for it answers `409`. A task or server started from a terminal in the instant between the last check and git's delete is still not excluded.

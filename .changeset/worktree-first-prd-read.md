---
"@n-dx/web": patch
---

Opening another worktree in the dashboard shows its PRD on the first load instead of "No PRD data found".

The server creates a worktree's workspace on the first request that names it, and now holds that request until the worktree's PRD cache is written. A folder tree has no `prd.md` to fall back to, so the request used to answer 404 for about a second.

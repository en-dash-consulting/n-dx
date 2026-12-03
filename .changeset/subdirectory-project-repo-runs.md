---
"@n-dx/web": patch
---

The dashboard's Runs list (all worktrees), its stale-run check and orphaned-run cleanup, and the Sidecar Diagnose run lens now find the runs of a project initialised in a subdirectory of its git repository.

They read each worktree's `<worktree>/<subdirectory>/.hench/runs` instead of `<worktree>/.hench/runs`, and the Diagnose run fallback runs `hench runs diagnose` in that project directory.

---
"@n-dx/hench": patch
---

`ndx work` can run validation checks that read tracked files and diffs in a linked Git worktree.

Hench verifies the link in both directions before granting read access to selected Git metadata. The checks recognize the default merge drivers installed by `ndx init` and desktop worktree settings such as `core.untrackedCache`. When Git cannot read a refused worktree, Hench identifies the link, file or configuration line to inspect without printing private values. The validation process cannot write to the external Git directory.

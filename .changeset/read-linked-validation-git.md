---
"@n-dx/hench": patch
---

`ndx work` can run validation checks that read tracked files and diffs in a linked Git worktree.

Hench verifies the link in both directions before granting read access to selected Git metadata. Unsupported configurations and redirected links receive no extra access. The validation process cannot write to the external Git directory.

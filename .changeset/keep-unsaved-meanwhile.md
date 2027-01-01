---
"@n-dx/hench": patch
---

A merge, a commit or a staged version you make while an `ndx work --keep-unsaved` build runs stays exactly as you made it.

- During a merge, a rebase, a cherry-pick or a conflict the build commits nothing, leaves everything that is staged as it is, says so and fails. It names files of yours that are staged now. Until now it took the other branch's files out of your merge, or ended the merge with its own commit.
- A new commit you make while a commit hook of n-dx's runs is never rewritten. The run fails when n-dx's own commit before it holds a file of yours.
- A version or a permission you stage while such a hook runs stays staged, and the build names the file.

---
"@n-dx/hench": patch
---

With `ndx work --keep-unsaved`, quick review (experimental, off by default; enable with `--quick-review`) starts no fixes while any file is unsaved.

This includes a file marked `assume-unchanged` or `skip-worktree`, which `git status` does not list.

---
"@n-dx/hench": patch
---

`ndx work` now checks and tests a changed file whose name has accented or non-Latin characters, instead of quietly skipping it after the task.

Changed-file discovery read `git diff --name-only` with git's default `core.quotepath`, which prints such a name as an escaped, quoted string that matches no file. It now passes `-c core.quotepath=false`.

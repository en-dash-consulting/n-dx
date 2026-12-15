---
"@n-dx/hench": patch
---

`ndx work` single runs, `--auto` and `--loop` now print the line `rex next` prints for tasks on the branch from an earlier branch of its name. When this checkout records no work-set fork point and some of those tasks are open, the line is a warning that names `rex branch add` to take them back.

`ndx work` also keeps narrowing to the branch's work set after the default branch has taken in the set's rows, as `rex next` does.

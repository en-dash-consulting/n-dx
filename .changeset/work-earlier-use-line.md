---
"@n-dx/hench": patch
---

`ndx work` single runs, `--auto` and `--loop` now print the line `rex next` prints for tasks on the branch from an earlier branch of its name. When this checkout had no work-set fork point recorded when those tasks were read and some of them are open, the line is a warning that names `rex branch add` to take them back. The warning stays after a later `rex branch add` records the fork point, until each task is added back or finished.

`ndx work` also keeps narrowing to the branch's work set after the default branch has taken in the set's rows, as `rex next` does.

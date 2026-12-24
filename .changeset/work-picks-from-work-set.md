---
"@n-dx/hench": patch
"@n-dx/core": patch
"@n-dx/rex": patch
---

`ndx work` (`hench run`) picks only from the current branch's work set when it has one: autoselection, the interactive menu, `--loop` and `--plan-queue`. `--any` picks outside it, and an explicit `--task` bypasses it. Items on the planned run queue are taken before the set narrows selection, each as an explicit `--task`, so a queued task outside the set still runs first; check the queue, or use `--queue-only`, before unattended work. When every task in the set is done, the run says "This branch's work set is finished: all its tasks are done; selection stays narrowed to it, and --any picks outside it"; when open tasks remain but none can be picked, it says "Nothing in this branch's work set can be picked: …; --any picks outside it" and names each task and why. `ndx work --resolve` reports the set as `workSet`, with its branch and ids, or `null` when there is none. On the default branch, a detached HEAD or a branch with no assignment, selection is unchanged. rex exports `currentWorkSet`.

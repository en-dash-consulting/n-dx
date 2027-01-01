---
"@n-dx/rex": patch
---

A feature branch keeps its work set after the default branch takes in its rows (a squash-merge with tasks still open, or a stacked child landing first) and the branch merges or rebases onto it. Before, `rex branch show` said there was no work set and `rex next` and `get_next_task` picked from the whole PRD.

The first `rex branch add` or MCP `assign_to_branch` on a branch records where the branch left the default branch in the checkout's git config, as `branch.<name>.ndxWorkSetBase`. Earlier use of the branch name is then read at that commit, not at the current merge-base. Git deletes the key with the branch and moves it on `git branch -m`, so a branch cut again under a merged name still starts with no work set.

Where the key is missing (a fresh clone, another machine), tasks on the branch can read as earlier use. If some of those tasks are open, `rex next`, `get_next_task` and `rex branch show` say so and name the `rex branch add` command that takes them back (`earlierUse.readopt` in JSON), even when the branch has other tasks of its own. A `rex branch add` or MCP `assign_to_branch` there that leaves them out names them and the same command (`earlierUse` in its result). It also records them in git config as `branch.<name>.ndxWorkSetReadopt`, so the warning stays after the key is written, until each task is added back or finished. A task that is blocked or deferred at the time stays recorded too: the suggested command leaves it out while it cannot be added, and names it again once it is pending. A selection on a branch that no task names no longer runs git for this check.

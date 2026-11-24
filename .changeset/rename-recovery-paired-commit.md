---
"@n-dx/hench": patch
---

When `ndx work` stops over leftover work that includes a renamed file, it now prints one commit naming both ends of the rename, and the other leftover paths keep their usual commands.

Previously a single rename withheld every recovery command in the message. The printed `git commit -- <old path> <new path>` lands the rename together with any edit made after the move, and leaves other staged or unstaged changes alone; no `git stash` is offered for a rename. With fail-forward on (`features.git.failForward`), the loop now commits a leftover rename pair the same way instead of stopping over it.

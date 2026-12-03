---
"@n-dx/hench": patch
"@n-dx/web": patch
---

`ndx work --plan-queue` gives each track after the first a command that adds its own worktree (or reuses one) and runs there, so tracks can start side by side.

The command is `git -C "<this checkout>" worktree add -b ndx/track-<id> "<main>-worktrees/track-<id>"`, so it does the same whichever terminal it is pasted into, followed by the track's `ndx work` steps targeting that path; an existing `ndx/track-<id>` branch is checked out instead of created, and a worktree that already has it is reused with no add. This checkout is never reused, and neither is a track worktree deleted by hand: its command removes that one stale entry (`git worktree remove --force`), leaving any other worktree's entry alone, and adds it again. A worktree is named only when the change is committed at this checkout's HEAD and an existing track branch contains that HEAD, so the track never starts on a base missing its tasks; and while a run is live in a change's track worktree, the change is left out of the plan until that run ends. Outside a git repository no worktree can be named, nor at a path a quoted shell word would not keep intact (one holding `"`, `$`, a backtick, `%` or `!`), and such a track's command still targets `.`.

Live's Ready next and the Sidecar run-plan card say which tracks create or reuse a worktree. Start track on such a track still starts nothing from a card: the agent is told to have the operator run the track's command, which it quotes whole.

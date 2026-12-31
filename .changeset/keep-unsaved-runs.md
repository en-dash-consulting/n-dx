---
"@n-dx/core": patch
"@n-dx/hench": patch
"@n-dx/web": patch
---

`ndx work --keep-unsaved` starts over unsaved files and leaves them alone: the run commits none of them and fails, naming the file, if one changed.

n-dx's planning files are the exception: they are committed first, as in any autonomous run, also when other files are unsaved. The run then records each other unsaved file by hash, keeps only paths and hashes on the run record, and tells the agent which files are not its own.

No commit n-dx makes holds one of those files, whatever a commit hook adds: it is taken out again at once, and work that was already staged stays staged. A hook that changes, deletes or stashes one fails the run, which names the file, also when the commit went through; a loop ends there. A commit the agent made with one of those files fails the run and is left in place. A run that ends without its commit unstages its own work.

Before anything else, each unsaved file is copied to a folder inside git's own, readable by its owner only and in no commit or ref. The copy goes away when every file is as it was at the end; otherwise it stays, also after a killed run. `hench unsaved list`, `put-back` and `done` show the copies, put files back with their mode and staged version, and delete a copy; a file that cannot be put back is named and the others are, and so is one the project got a newer version of since. When the build changed or deleted the copy itself, the run says so. Each has `--format=json`. The run record names the copied files in `unsavedCopy`.

A file git ignored before the run is never committed, also when the run takes it out of `.gitignore`, moves it or copies it: the run fails and names it. When the agent committed one itself, the run fails and names the commit; so it does when a commit on another branch holds what an unsaved or ignored file held. Ignored files are not copied. One that changed or is gone at the end is named, and so is an ignored folder that is gone; a change inside an ignored folder that is still there goes unnoticed. Files marked `assume-unchanged` or `skip-worktree` that differ from git's index are recorded and copied like the others.

The run does not start, and `--resolve` answers `git-in-progress`, while a merge, rebase, revert, cherry-pick or patch is under way; nor when an unsaved file cannot be read or copied, which it answers as `unsaved-unreadable`; nor when an unsaved folder is a git repository of its own (`unsaved-repository`). Ctrl-C asks nothing and reverts nothing.

The option is for one run: a task cannot save it, no setting turns it on, and `POST /api/hench/execute` accepts it as `keepUnsaved`. Without it, `--allow-dirty` included, runs behave as before.

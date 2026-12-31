---
"@n-dx/core": patch
"@n-dx/hench": patch
"@n-dx/web": patch
---

`ndx work --keep-unsaved` starts over unsaved files and leaves them alone: the run commits none of them and fails, naming the file, if one changed.

n-dx's planning files are the exception: they are committed first, as in any autonomous run, also when other files are unsaved. The run then records each other unsaved file by hash, keeps only paths and hashes on the run record, and tells the agent which files are not its own.

No commit n-dx makes holds one of those files, whatever a commit hook adds: it is taken out again at once, and work that was already staged stays staged. A hook that changes one on disk does not fail the run; the output names the file and the run record lists it in `unsavedTouched`. A commit the agent made with one of those files fails the run and is left in place.

The run does not start, and `--resolve` answers `git-in-progress`, while a merge, rebase, revert, cherry-pick or patch is under way. Ctrl-C asks nothing and reverts nothing.

The option is for one run: a task cannot save it, no setting turns it on, and `POST /api/hench/execute` accepts it as `keepUnsaved`. Without it, `--allow-dirty` included, runs behave as before.

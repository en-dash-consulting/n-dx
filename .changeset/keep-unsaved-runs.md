---
"@n-dx/core": patch
"@n-dx/hench": patch
"@n-dx/web": patch
---

`ndx work --keep-unsaved` starts over unsaved files and leaves them alone: the run commits none of them and fails, naming the file, if one changed.

The run records each unsaved file by hash before the agent starts, keeps only paths and hashes on the run record, and tells the agent which files are not its own. Its commits name their paths, so work that was already staged stays staged and uncommitted. A commit that contains one of those files fails the run and is left in place. The option is for one run: a task cannot save it, no setting turns it on, and `POST /api/hench/execute` accepts it as `keepUnsaved`. Without it, `--allow-dirty` included, runs behave as before.

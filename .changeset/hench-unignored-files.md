---
"@n-dx/hench": patch
---

`ndx work` never stages, commits or deletes a file git ignored before the run; a task that stops ignoring one now ends with that file left for you to commit.

Action needed: when a task ends this way, put the ignore rule back, or commit the named files yourself if they belong in the repository, then complete the task.

Before, a task or its test command that took a rule such as `*.log` out of `.gitignore` could put your private `local.log` in the task's commit. Hench now reads what git ignores once, before the agent starts, with or without quick review. Such a file is left out of the task's commit, of review repairs and of fail-forward commits, and a rollback keeps it. If git shows one as uncommitted after the last tests, the task is not completed: the error and the run verdict name it apart from the task's own work, with no `git add` command for it, and a loop stops. The names are on the run record as `unignored`. A file the agent committed itself is left as it is. When git cannot list what it ignores before the run, hench stages none of the run's files by itself and says why.

A new file the task adds to a folder git used to ignore is the task's own work and is committed: only the files that were there before the run are protected. A folder with more than 1,000 entries, such as `node_modules`, is protected as a whole.

With quick review on (experimental, off by default), no fix session starts while git shows such a file, and a fix that edits one is undone before any check reads it.

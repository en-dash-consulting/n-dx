---
"@n-dx/hench": patch
---

`ndx work` no longer stages, commits or deletes a file git ignored before the run; a task that makes one visible to git now ends with that file left to you.

Action needed: when a task ends this way, put the ignore rule or the moved file back, or commit the named files yourself if they belong in the repository, then complete the task.

Before, a task or its test command that took a rule such as `*.log` out of `.gitignore` could put your private `local.log` in the task's commit. Hench now reads what git ignores once, before the agent starts, with or without quick review. Such a file is left out of the task's commit, of review repairs and of fail-forward commits, and a rollback keeps it. If git shows one as uncommitted after the last tests, the task is not completed: the error and the run verdict name it apart from the task's own work, with no `git add` command for it, and a loop stops. The names are on the run record as `unignored`. A file the agent committed itself is left as it is. When git cannot list what it ignores before the run, hench stages none of the run's files by itself and says why.

The file is also recognised after the run moved or renamed it, also when a tool such as `git stash` then wrote it again, and as a copy with the same name and bytes while the original, or the file it links to, is still there; the error then names where it came from (`unignored.from` on the run record). A new file your build copies or links into an ignored folder is the task's own work and is committed. Not recognised: a copy under another name or with changed contents, a moved file that was then written again with other contents or is over 1 MiB, and a file moved or copied out of a folder protected as a whole. The configuration guide lists every limit, and the case where a leftover build output makes hench refuse the task's own file.

A new file the task adds to a folder git used to ignore is the task's own work and is committed: only the files that were there before the run are protected. A folder with more than 1,000 entries, such as `node_modules`, is protected as a whole.

With quick review on (experimental, off by default), no fix session starts while git shows such a file, and a fix that edits one is undone before any check reads it.
